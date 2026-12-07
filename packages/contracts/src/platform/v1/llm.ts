import { z } from 'zod';

/**
 * Field sensitivity for the model gateway (CLAUDE.md rule 13). Modules label the fields of their
 * views with it in their contracts; `platform/llm` refuses a call that would send a `sensitive`
 * value to any model, before any network access.
 *
 * - `public`: may go to any configured model.
 * - `internal`: company data without names or pay; may go to any configured model.
 * - `sensitive`: names, national id, contact, salary, performance; never leaves the gateway.
 */
export const FieldSensitivitySchema = z.enum(['public', 'internal', 'sensitive']);
export type FieldSensitivity = z.infer<typeof FieldSensitivitySchema>;
