/**
 * DynamicForm
 *
 * A React island that renders a Freshdesk-backed form dynamically from
 * field configuration fetched at build time by the Astro page.
 *
 * Why a React island?
 *   Forms require client-side interactivity — validation state, submission
 *   handling, field error display, success/loading/error UI transitions.
 *   The field *config* is static (fetched at build time and passed as props),
 *   but the form *behavior* must run in the browser.
 *
 * Data flow:
 *   1. Astro page fetches field config from Freshdesk API at build time
 *   2. Filtered fields array is passed as props to this component
 *   3. renderField maps each field type to the appropriate USWDS component
 *   4. On submit, buildPayload transforms RHF values into a Freshdesk ticket shape
 *   5. Payload (including reCAPTCHA token) is POSTed to the Lambda proxy,
 *      which verifies reCAPTCHA and forwards the ticket to Freshdesk
 *
 * Dynamic sections:
 *   Dropdown fields with dynamic sections track their selected value in
 *   sectionSelections state. renderField uses this to show/hide section
 *   fields inline below the dropdown. Hidden section fields are unregistered
 *   from RHF so their values are excluded from the payload.
 *
 * FormProvider:
 *   This component uses FormProvider to expose the RHF form context to all
 *   child field components. Field components that need unregister (e.g. for
 *   "Other" free text fields) access it via useFormContext rather than having
 *   it passed as a prop.
 *
 * Error fallback:
 *   If getFormFields throws at build time, the Astro page catches it and passes
 *   error={true}. This component renders a fallback message instead of the form.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FieldError } from 'react-hook-form';
import { FormProvider, useForm } from 'react-hook-form';
import {
  clearPrefillUrl,
  getDynamicSectionSelectionsFromPrefill,
  getFormPrefillResultFromSearch,
} from '../../../../util/formPrefill';
import { buildPayload } from '../../../../util/freshdesk/buildPayload';
import { getSectionFieldIds } from '../../../../util/freshdesk/getFormFields';
import type { FreshdeskField } from '../../../../util/freshdesk/types';
import { getRecaptchaToken } from '../../../../util/recaptcha';
import { trackFormSubmitSuccess } from '../../../layout/analytics/forms';
import ConsentField, { CONSENT_FIELD_NAME } from '../../fields/ConsentField';
import HoneypotField from '../../fields/HoneypotField';
import { finalConsentExportNote, ticketFormFields } from '../../markdownExport';
import {
  type FormMessages,
  fieldErrors,
  formErrors,
  formMessages,
} from '../../util/errorMessages';
import { renderField } from '../helpers/renderField';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type FormStatus = 'idle' | 'submitting' | 'success' | 'error';

const PREFILL_NOTICE = {
  heading: 'Some fields were prepopulated',
  text: 'Please review the prefilled information and complete any additional required fields before submitting.',
};

const SKIPPED_PREFILL_NOTICE = {
  heading: 'Some prefilled values could not be applied',
  text: 'Please review all fields and complete any missing information before submitting.',
};

function getPrefillFieldLabel(field: FreshdeskField): string {
  return field.label_for_customers || field.name;
}

type SkippedPrefillField = {
  name: string;
  label: string;
};

interface DynamicFormProps {
  // Filtered, enriched field config from getFormFields — only fields where
  // displayed_to_customers is true and archived is false. Dropdown fields
  // include choices and sections populated at build time.
  fields: FreshdeskField[];
  // The Freshdesk form ID used to fetch this form config.
  // Reused to create a deterministic DOM id for the description element.
  formId: string;
  fdDescription?: string | null;
  // The Freshdesk ticket type string for this form
  // (e.g. "Published Research Submission").
  // Used as both ticket `type` and ticket `subject` in buildPayload.
  formType: string;
  // The URL of the Lambda proxy endpoint.
  // Provided by the Astro page so it can vary per environment.
  // Set via FRESHDESK_PROXY_URL in apps/site/.env.
  submitUrl: string;
  // The reCAPTCHA v3 site key for the current environment.
  // Passed from the Astro page via import.meta.env.PUBLIC_RECAPTCHA_SITE_KEY.
  // Used to obtain a token before submission — the Lambda verifies it.
  recaptchaSiteKey: string;
  // Per-form copy for fallback, submit-error, and success states.
  messages?: FormMessages;
  // True if getFormFields threw at build time — renders fallback UI.
  error?: boolean;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function DynamicForm({
  fields,
  formId,
  fdDescription = null,
  formType,
  submitUrl,
  recaptchaSiteKey,
  messages = formMessages.getHelp,
  error = false,
}: DynamicFormProps) {
  const analyticsFormName = formType;
  const [status, setStatus] = useState<FormStatus>('idle');
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [hasAppliedPrefillValues, setHasAppliedPrefillValues] = useState(false);
  const [skippedPrefillFields, setSkippedPrefillFields] = useState<
    SkippedPrefillField[]
  >([]);
  const errorSummaryRef = useRef<HTMLDivElement>(null);
  const confirmationRef = useRef<HTMLDivElement>(null);
  const hasAppliedPrefillRef = useRef(false);
  const freshdeskDescriptionId = `fd-id_${formId}`;

  // Tracks the currently selected value for each dropdown that has sections.
  // Keyed by field name, value is the selected choice value string.
  // Updated by onSectionChange when the user selects a dropdown option.
  const [sectionSelections, setSectionSelections] = useState<
    Record<string, string>
  >({});

  // methods is the full RHF form instance. Spread into FormProvider so all
  // child field components can access register, unregister, control, etc.
  // via useFormContext without needing them passed as props.
  const methods = useForm<Record<string, unknown>>({
    mode: 'onSubmit', // Validate on submit, not while typing
    reValidateMode: 'onChange', // Clear errors in real time as user fixes them
  });

  const {
    register,
    control,
    handleSubmit,
    reset,
    formState: { errors },
  } = methods;

  useEffect(() => {
    if (typeof window === 'undefined' || hasAppliedPrefillRef.current) {
      return;
    }

    const { prefillValues, skippedFieldNames } = getFormPrefillResultFromSearch(
      fields,
      window.location.search,
    );

    hasAppliedPrefillRef.current = true;
    setHasAppliedPrefillValues(Object.keys(prefillValues).length > 0);
    setSkippedPrefillFields(
      skippedFieldNames.map((fieldName) => {
        const field = fields.find((candidate) => candidate.name === fieldName);
        return {
          name: fieldName,
          label: field ? getPrefillFieldLabel(field) : fieldName,
        };
      }),
    );

    if (Object.keys(prefillValues).length === 0) {
      return;
    }

    reset(prefillValues);
    setSectionSelections(
      getDynamicSectionSelectionsFromPrefill(fields, prefillValues),
    );
  }, [fields, reset]);

  // Called by SelectField (via renderField) when a section-controlling
  // dropdown changes. Updates sectionSelections which triggers a re-render,
  // showing or hiding the appropriate section fields.
  // useCallback prevents unnecessary re-renders of child components.
  const onSectionChange = useCallback((fieldName: string, value: string) => {
    setSectionSelections((prev) => ({ ...prev, [fieldName]: value }));
  }, []);

  // IDs of fields that belong to dynamic sections.
  // These are skipped during top-level rendering — they only appear
  // inline below their parent dropdown when their section is triggered.
  const sectionFieldIds = getSectionFieldIds(fields);

  // ---------------------------------------------------------------------------
  // Fallback — shown when getFormFields failed at build time
  // ---------------------------------------------------------------------------

  if (error) {
    return (
      <div
        className="usa-alert usa-alert--error custom-form"
        data-markdown-exclude
      >
        <div className="usa-alert__body">
          <h3 className="usa-alert__heading">{messages.unavailableHeading}</h3>
          <p className="usa-alert__text">{messages.unavailableText}</p>
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // Success state — replaces the form after a successful submission
  // ---------------------------------------------------------------------------

  if (status === 'success') {
    return (
      // tabIndex={-1} allows focus to be programmatically moved here
      // after submission, per the UX spec accessibility requirement.
      <div ref={confirmationRef} tabIndex={-1}>
        <output className="usa-alert usa-alert--success display-block">
          <div className="usa-alert__body">
            <h2 className="usa-alert__heading">{messages.successHeading}</h2>
            <p className="usa-alert__text">{messages.successText}</p>
          </div>
        </output>

        <div className="margin-top-3">
          {/* TODO: Per-form button labels and destinations — confirm with content team */}
          <button
            type="button"
            className="usa-button usa-button--outline margin-right-2"
            onClick={() => {
              clearPrefillUrl();
              reset({});
              setSectionSelections({});
              setHasAppliedPrefillValues(false);
              setSkippedPrefillFields([]);
              setStatus('idle');
            }}
          >
            Submit another
          </button>
          <a className="usa-button" href="/">
            Return to home
          </a>
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // Submit handler
  // ---------------------------------------------------------------------------

  const onSubmit = async (values: Record<string, unknown>) => {
    setStatus('submitting');
    setSubmitError(null);

    try {
      // Get reCAPTCHA token before building payload.
      // The Lambda proxy verifies this token with Google before forwarding
      // the ticket to Freshdesk. See services/freshdesk/handler.py.
      const recaptchaToken = await getRecaptchaToken(recaptchaSiteKey);

      const payload = {
        ...buildPayload(values, fields, formType),
        recaptcha_token: recaptchaToken,
      };

      const response = await fetch(submitUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        throw new Error(`Submit failed: ${response.status}`);
      }

      trackFormSubmitSuccess(analyticsFormName);
      setStatus('success');

      // Move focus to confirmation message per UX spec accessibility requirement.
      // setTimeout defers until after React re-renders the success state.
      setTimeout(() => confirmationRef.current?.focus(), 0);
    } catch {
      setStatus('error');
      setSubmitError(messages.submitError);
    }
  };

  const onError = () => {
    // Validation failed — move focus to error summary per UX spec.
    setTimeout(() => errorSummaryRef.current?.focus(), 0);
  };

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  const errorFields = Object.keys(errors);
  const showPrefillNotice =
    hasAppliedPrefillValues && skippedPrefillFields.length === 0;
  const ariaDescribedById = fdDescription ? freshdeskDescriptionId : undefined;

  return (
    <FormProvider {...methods}>
      <form
        className="usa-form usa-form--large"
        data-analytics-form={analyticsFormName}
        aria-describedby={ariaDescribedById}
        data-markdown-form={JSON.stringify({
          fields: ticketFormFields(fields),
          note: finalConsentExportNote,
        })}
        onSubmit={handleSubmit(onSubmit, onError)}
        noValidate // Disable native browser validation — RHF handles it
      >
        {/* Submission error banner — shown when the Lambda POST fails */}
        {status === 'error' && submitError && (
          <div
            className="usa-alert usa-alert--error margin-bottom-3"
            role="alert"
          >
            <div className="usa-alert__body">
              <p className="usa-alert__text">{submitError}</p>
            </div>
          </div>
        )}

        {/* Validation error summary — shown after a failed submit attempt.
            Focus moves here programmatically via onError so screen reader
            users hear the summary immediately. */}
        {errorFields.length > 0 && (
          <div
            ref={errorSummaryRef}
            className="usa-alert usa-alert--error margin-bottom-3"
            role="alert"
            tabIndex={-1}
          >
            <div className="usa-alert__body">
              <h2 className="usa-alert__heading">
                {formErrors.summary.heading}
              </h2>
              <ul className="usa-list">
                {errorFields.map((fieldName) => (
                  <li key={fieldName}>
                    <a href={`#${fieldName}`}>
                      {errors[fieldName]?.message as string}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {showPrefillNotice && (
          <div className="usa-alert usa-alert--info margin-bottom-3">
            <div className="usa-alert__body">
              <h2 className="usa-alert__heading">{PREFILL_NOTICE.heading}</h2>
              <p className="usa-alert__text">{PREFILL_NOTICE.text}</p>
            </div>
          </div>
        )}

        {skippedPrefillFields.length > 0 && (
          <div className="usa-alert usa-alert--warning margin-bottom-3">
            <div className="usa-alert__body">
              <h2 className="usa-alert__heading">
                {SKIPPED_PREFILL_NOTICE.heading}
              </h2>
              <p className="usa-alert__text">{SKIPPED_PREFILL_NOTICE.text}</p>
              <ul className="usa-list margin-top-1 margin-bottom-0">
                {skippedPrefillFields.map((field) => (
                  <li key={field.name}>{field.label}</li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {/* Required fields note — per UX spec, appears at top of every form */}
        <p className="usa-hint margin-bottom-2">
          Required fields are marked with an asterisk (*).
        </p>

        {/* Form intro text */}
        <p className="margin-bottom-3">
          Enter the required information below to complete your submission.
        </p>

        {fdDescription && (
          <p id={freshdeskDescriptionId} className="usa-sr-only">
            {fdDescription}
          </p>
        )}

        {/* Dynamic fields — rendered from Freshdesk field config.
            Fields that belong to dynamic sections are skipped here —
            they are rendered inline below their parent dropdown by renderField. */}
        {fields
          .filter((field) => !sectionFieldIds.has(field.id))
          .map((field) =>
            renderField(
              field,
              register,
              control,
              errors,
              sectionSelections,
              onSectionChange,
            ),
          )}

        {/* Hardcoded fields — not derived from Freshdesk config */}
        <ConsentField
          register={register(CONSENT_FIELD_NAME, {
            required: fieldErrors.consent.required,
          })}
          error={errors[CONSENT_FIELD_NAME] as FieldError | undefined}
        />

        <HoneypotField register={register('website')} />

        {/* Submit button — disabled while submitting to prevent double submission.
            Label changes to "Submitting…" so users know something is happening. */}
        <button
          type="submit"
          className="usa-button margin-top-3"
          disabled={status === 'submitting'}
          aria-disabled={status === 'submitting'}
        >
          {status === 'submitting' ? 'Submitting…' : 'Submit'}
        </button>
      </form>
    </FormProvider>
  );
}
