/**
 * getCustomObjectSchema
 *
 * Fetches a custom object schema's field definitions from the Freshdesk
 * custom objects API at build time (called from Astro page frontmatter,
 * never client-side).
 *
 * Why build time?
 *   - Keeps the Freshdesk API key server-side only — never exposed to the browser
 *   - Bakes field config into the page as props — no client fetch, no loading flicker
 *   - Fails fast at build if the API is unreachable, rather than silently at runtime
 *
 * Relationship to getFormFields:
 *   This utility serves the same purpose as getFormFields but for custom
 *   object schemas rather than ticket forms. The key differences:
 *   - No per-field enrichment needed — choices are already included in the
 *     schema response (unlike ticket forms which require separate per-field fetches)
 *   - No dynamic sections to resolve — custom objects don't support them natively
 *   - Field filtering uses `visible` and `deleted` instead of
 *     `displayed_to_customers` and `archived`
 *   - PRIMARY fields are always excluded — set programmatically by
 *     buildCustomObjectPayload, never collected from user input
 *   - RELATIONSHIP fields are excluded with a build-time warning —
 *     not yet supported by the renderer. See renderCustomObjectField.tsx.
 *
 * The caller (Astro frontmatter) is responsible for catching errors and passing
 * an error prop to the form component so it can render the fallback UI.
 */

import type {
  CustomObjectField,
  CustomObjectSchema,
} from './typesCustomObjects';

export interface CustomObjectFormSchema {
  fields: CustomObjectField[];
  primaryFieldName: string;
  fdTitle: string | null;
  fdDescription: string | null;
}

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------

// These are injected at build time via Astro/Vite's env system.
// In Astro, environment variables are accessed via import.meta.env,
// not process.env. Variables must be defined in .env at the repo root.
const FRESHDESK_DOMAIN = import.meta.env.FRESHDESK_DOMAIN;
const FRESHDESK_API_KEY = import.meta.env.FRESHDESK_API_KEY;

// ---------------------------------------------------------------------------
// Auth helper
// ---------------------------------------------------------------------------

/**
 * Builds the Basic Auth header value for Freshdesk API requests.
 *
 * Freshdesk uses HTTP Basic auth where the API key is the username
 * and the password is literally the string "X" — this is their convention,
 * not a placeholder. See: https://developers.freshdesk.com/api/#authentication
 */
function getAuthHeader(): string {
  return `Basic ${btoa(`${FRESHDESK_API_KEY}:X`)}`;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function shouldRetrySchemaFetch(status: number): boolean {
  return status === 401 || status >= 500;
}

async function fetchCustomObjectSchemaResponse(
  schemaId: string | number,
  maxAttempts: number = 5,
): Promise<Response> {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const response = await fetch(
      `https://${FRESHDESK_DOMAIN}/api/v2/custom_objects/schemas/${schemaId}`,
      {
        headers: {
          Authorization: getAuthHeader(),
          'Content-Type': 'application/json',
        },
      },
    );

    if (
      response.ok ||
      !shouldRetrySchemaFetch(response.status) ||
      attempt === maxAttempts
    ) {
      return response;
    }

    await delay(attempt * 300);
  }

  throw new Error(`Failed to fetch custom object schema ${schemaId}`);
}

async function getResponseText(response: Response): Promise<string> {
  return typeof response.text === 'function' ? response.text() : '';
}

// ---------------------------------------------------------------------------
// Field filter
// ---------------------------------------------------------------------------

/**
 * Returns true if a custom object field should be included in the rendered form.
 *
 * Excludes:
 *   - visible: false — fields hidden from the record view
 *   - deleted: true — soft-deleted fields still present in the API response
 *   - type PRIMARY — the record identifier, always set programmatically
 *     by buildCustomObjectPayload, never collected from user input
 *   - type RELATIONSHIP — not yet supported by the renderer. Excluded with
 *     a build-time warning so it's visible in CI logs without breaking the
 *     build. When support is added, add a RELATIONSHIP case to
 *     renderCustomObjectField and remove this exclusion.
 *
 * Note: Unlike ticket forms, there is no `displayed_to_customers` equivalent.
 * All visible, non-deleted, non-PRIMARY, non-RELATIONSHIP fields are included.
 */
function isVisibleField(field: CustomObjectField): boolean {
  if (!field.visible || field.deleted) return false;
  if (field.type === 'PRIMARY') return false;
  if (field.type === 'RELATIONSHIP') {
    console.warn(
      `getCustomObjectSchema: RELATIONSHIP field "${field.name}" was excluded — ` +
        `not yet supported by the renderer. See renderCustomObjectField.tsx.`,
    );
    return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Main export
// ---------------------------------------------------------------------------

/**
 * Fetches and filters the field definitions for a custom object schema.
 *
 * @param schemaId - The numeric ID of the custom object schema.
 *   Stored in .env as FRESHDESK_CUSTOM_OBJECT_{NAME}_SCHEMA_ID.
 *   Obtain by calling GET /api/v2/custom_objects/schemas and noting the `id`.
 * @returns Filtered array of CustomObjectField objects plus the schema's
 *   PRIMARY field name so submit-time payload construction can use the real
 *   identifier key instead of assuming it is always `name`.
 * @throws If the Freshdesk API returns a non-ok response.
 */
export async function getCustomObjectSchema(
  schemaId: string | number,
): Promise<CustomObjectFormSchema> {
  const response = await fetchCustomObjectSchemaResponse(schemaId);

  if (!response.ok) {
    const responseText = await getResponseText(response);
    throw new Error(
      `Freshdesk API error fetching custom object schema ${schemaId}: ` +
        `${response.status} ${response.statusText}${responseText ? ` - ${responseText}` : ''}`,
    );
  }

  const schema: CustomObjectSchema = await response.json();

  const primaryField = schema.fields.find((field) => field.type === 'PRIMARY');

  return {
    fields: schema.fields.filter(isVisibleField),
    primaryFieldName: primaryField?.name ?? 'name',
    fdTitle: schema.title ?? null,
    fdDescription: schema.description ?? null,
  };
}
