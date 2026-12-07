/**
 * A stand-in for an OpenAI-compatible model server on localhost (S13 tests): records every
 * request, answers with a programmable function, and can fail on demand.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface FakeLlmRequest {
  authorization: string | undefined;
  body: {
    model: string;
    messages: { role: string; content: string }[];
    [key: string]: unknown;
  };
}

export class FakeLlm {
  private server: Server | null = null;
  readonly requests: FakeLlmRequest[] = [];
  url = '';
  /** What the model answers for a request (the assistant message content). */
  answer: (request: FakeLlmRequest) => string = () => '{}';
  usage = { prompt_tokens: 120, completion_tokens: 12 };
  private failures: number[] = [];

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const request: FakeLlmRequest = {
          authorization: req.headers.authorization,
          body: JSON.parse(Buffer.concat(chunks).toString()) as FakeLlmRequest['body'],
        };
        this.requests.push(request);
        const status = this.failures.shift();
        res.writeHead(status ?? 200, { 'content-type': 'application/json' });
        if (status) {
          res.end(JSON.stringify({ error: { message: 'failure' } }));
          return;
        }
        res.end(
          JSON.stringify({
            choices: [{ message: { role: 'assistant', content: this.answer(request) } }],
            usage: this.usage,
          }),
        );
      });
    });
    await new Promise<void>((resolve) => this.server!.listen(0, '127.0.0.1', resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/v1`;
  }

  async stop(): Promise<void> {
    await new Promise((resolve) => this.server?.close(resolve));
  }

  failNext(status: number): void {
    this.failures.push(status);
  }

  /** The person's text in a classification request. */
  static userText(request: FakeLlmRequest): string {
    return request.body.messages.find((m) => m.role === 'user')?.content ?? '';
  }
}
