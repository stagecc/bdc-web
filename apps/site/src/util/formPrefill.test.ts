import { describe, expect, it } from 'vitest';
import {
  clearPrefillUrl,
  EMAIL_PATTERN,
  getDynamicSectionSelectionsFromPrefill,
  getFormPrefillResultFromSearch,
  getFormPrefillValuesFromSearch,
  getPrefillAlertState,
  getPrefillFieldSummaries,
  getSimplePrefillResultFromSearch,
  getSkippedFormPrefillFieldNamesFromSearch,
  isValidEmail,
} from './formPrefill';
import type { FreshdeskField } from './freshdesk/types';
import type { CustomObjectField } from './freshdesk/typesCustomObjects';

const makeFreshdeskField = (
  overrides: Partial<FreshdeskField>,
): FreshdeskField => ({
  id: 1,
  name: 'cf_test_field',
  label_for_customers: 'Test Field',
  type: 'custom_text',
  required_for_customers: false,
  displayed_to_customers: true,
  archived: false,
  ...overrides,
});

const makeCustomObjectField = (
  overrides: Partial<CustomObjectField>,
): CustomObjectField => ({
  id: 'field-001',
  name: 'test_field',
  label: 'Test Field',
  type: 'TEXT',
  position: 1,
  required: false,
  visible: true,
  deleted: false,
  placeholder: null,
  field_options: { unique: 'false' },
  choices: [],
  ...overrides,
});

const simplePrefillFields = ['name', 'email'];

describe('getFormPrefillValuesFromSearch', () => {
  it('returns supported Freshdesk text and select values keyed by field name', () => {
    const fields = [
      makeFreshdeskField({ name: 'requester', type: 'default_requester' }),
      makeFreshdeskField({ name: 'cf_project_name', type: 'custom_text' }),
      makeFreshdeskField({
        name: 'ticket_type',
        type: 'default_ticket_type',
        choices: [
          {
            id: 1,
            label: 'Website Issue',
            value: 'Website Issue',
            position: 1,
            parent_choice_id: 0,
            choices: [],
          },
        ],
      }),
    ];

    const prefillValues = getFormPrefillValuesFromSearch(
      fields,
      '?requester=user@example.com&cf_project_name=Cardio%20Study&ticket_type=Website%20Issue',
    );

    expect(prefillValues).toEqual({
      requester: 'user@example.com',
      cf_project_name: 'Cardio Study',
      ticket_type: 'Website Issue',
    });
  });

  it('ignores unknown parameters, blank values, and unsupported field types', () => {
    const fields = [
      makeFreshdeskField({ name: 'cf_project_name', type: 'custom_text' }),
      makeFreshdeskField({ name: 'cf_requested_count', type: 'custom_number' }),
    ];

    const prefillValues = getFormPrefillValuesFromSearch(
      fields,
      '?cf_project_name=%20%20%20&cf_requested_count=13&unknown=value',
    );

    expect(prefillValues).toEqual({});
  });

  it('supports Freshdesk paragraph fields', () => {
    const fields = [
      makeFreshdeskField({ name: 'cf_subject', type: 'custom_text' }),
      makeFreshdeskField({
        name: 'cf_submitted_description',
        type: 'custom_paragraph',
      }),
    ];

    const prefillValues = getFormPrefillValuesFromSearch(
      fields,
      '?cf_subject=Need%20help&cf_submitted_description=Detailed%20problem%20description',
    );

    expect(prefillValues).toEqual({
      cf_subject: 'Need help',
      cf_submitted_description: 'Detailed problem description',
    });
  });

  it('skips select values that do not match an allowed choice', () => {
    const fields = [
      makeFreshdeskField({
        name: 'ticket_type',
        type: 'default_ticket_type',
        choices: [
          {
            id: 1,
            label: 'Website Issue',
            value: 'Website Issue',
            position: 1,
            parent_choice_id: 0,
            choices: [],
          },
        ],
      }),
    ];

    const prefillValues = getFormPrefillValuesFromSearch(
      fields,
      '?ticket_type=Something%20Else',
    );

    expect(prefillValues).toEqual({});
  });

  it('supports custom object TEXT, PARAGRAPH, and DROPDOWN fields', () => {
    const fields = [
      makeCustomObjectField({ name: 'title', type: 'TEXT' }),
      makeCustomObjectField({
        name: 'research_area',
        type: 'DROPDOWN',
        choices: [{ id: 1, value: 'Genomics', position: 1 }],
      }),
      makeCustomObjectField({ name: 'abstract', type: 'PARAGRAPH' }),
    ];

    const prefillValues = getFormPrefillValuesFromSearch(
      fields,
      '?title=A%20study%20of%20things&research_area=Genomics&abstract=Longer%20summary',
    );

    expect(prefillValues).toEqual({
      title: 'A study of things',
      research_area: 'Genomics',
      abstract: 'Longer summary',
    });
  });

  it('accepts valid Freshdesk requester email prefill', () => {
    const fields = [
      makeFreshdeskField({ name: 'requester', type: 'default_requester' }),
    ];

    expect(
      getFormPrefillValuesFromSearch(fields, '?requester=user@example.com'),
    ).toEqual({
      requester: 'user@example.com',
    });
  });

  it('skips invalid Freshdesk requester email prefill', () => {
    const fields = [
      makeFreshdeskField({ name: 'requester', type: 'default_requester' }),
    ];

    expect(
      getFormPrefillValuesFromSearch(fields, '?requester=not-an-email'),
    ).toEqual({});
  });
});

describe('getSimplePrefillResultFromSearch', () => {
  it('returns trimmed known values and ignores unknown params', () => {
    const result = getSimplePrefillResultFromSearch(
      simplePrefillFields,
      '?name=%20Jane%20Doe%20&email=jane@example.com&unknown=value',
    );

    expect(result).toEqual({
      prefillValues: {
        name: 'Jane Doe',
        email: 'jane@example.com',
      },
      skippedFieldNames: [],
    });
  });

  it('supports caller-provided validators and last-value-wins behavior', () => {
    const result = getSimplePrefillResultFromSearch(
      simplePrefillFields,
      '?name=Jane%20Doe&email=not-an-email&email=jane@example.com',
      {
        email: isValidEmail,
      },
    );

    expect(result).toEqual({
      prefillValues: {
        name: 'Jane Doe',
        email: 'jane@example.com',
      },
      skippedFieldNames: [],
    });
  });

  it('reports skipped values when caller-provided validation fails', () => {
    expect(
      getSimplePrefillResultFromSearch(
        simplePrefillFields,
        '?name=Jane%20Doe&email=not-an-email',
        {
          email: isValidEmail,
        },
      ),
    ).toEqual({
      prefillValues: {
        name: 'Jane Doe',
      },
      skippedFieldNames: ['email'],
    });
  });
});

describe('isValidEmail', () => {
  it('matches the shared email prefill pattern', () => {
    expect(isValidEmail('jane@example.com')).toBe(true);
    expect(isValidEmail('not-an-email')).toBe(false);
    expect(EMAIL_PATTERN.test('jane@example.com')).toBe(true);
  });
});

describe('getFormPrefillResultFromSearch', () => {
  it('returns both applied and skipped prefill data in one pass', () => {
    const fields = [
      makeFreshdeskField({ name: 'cf_subject', type: 'custom_text' }),
      makeFreshdeskField({
        name: 'ticket_type',
        type: 'default_ticket_type',
        choices: [
          {
            id: 1,
            label: 'Website Issue',
            value: 'Website Issue',
            position: 1,
            parent_choice_id: 0,
            choices: [],
          },
        ],
      }),
    ];

    const result = getFormPrefillResultFromSearch(
      fields,
      '?cf_subject=Need%20help&ticket_type=Unknown&unknown=value',
    );

    expect(result).toEqual({
      prefillValues: {
        cf_subject: 'Need help',
      },
      skippedFieldNames: ['ticket_type'],
    });
  });

  it('treats repeated query params as last value wins for skipped reporting', () => {
    const fields = [
      makeFreshdeskField({
        name: 'ticket_type',
        type: 'default_ticket_type',
        choices: [
          {
            id: 1,
            label: 'Website Issue',
            value: 'Website Issue',
            position: 1,
            parent_choice_id: 0,
            choices: [],
          },
        ],
      }),
    ];

    const result = getFormPrefillResultFromSearch(
      fields,
      '?ticket_type=Unknown&ticket_type=Website%20Issue',
    );

    expect(result).toEqual({
      prefillValues: {
        ticket_type: 'Website Issue',
      },
      skippedFieldNames: [],
    });
  });
});

describe('getSkippedFormPrefillFieldNamesFromSearch', () => {
  it('returns field names whose supplied values were skipped', () => {
    const fields = [
      makeFreshdeskField({ name: 'cf_subject', type: 'custom_text' }),
      makeFreshdeskField({
        name: 'ticket_type',
        type: 'default_ticket_type',
        choices: [
          {
            id: 1,
            label: 'Website Issue',
            value: 'Website Issue',
            position: 1,
            parent_choice_id: 0,
            choices: [],
          },
        ],
      }),
      makeFreshdeskField({ name: 'cf_requested_count', type: 'custom_number' }),
    ];

    const skippedFieldNames = getSkippedFormPrefillFieldNamesFromSearch(
      fields,
      '?cf_subject=Need%20help&ticket_type=Unknown&cf_requested_count=13&unknown=value',
    );

    expect(skippedFieldNames).toEqual(['ticket_type', 'cf_requested_count']);
  });

  it('does not report applied or absent field values as skipped', () => {
    const fields = [
      makeFreshdeskField({ name: 'cf_subject', type: 'custom_text' }),
      makeFreshdeskField({
        name: 'ticket_type',
        type: 'default_ticket_type',
        choices: [
          {
            id: 1,
            label: 'Website Issue',
            value: 'Website Issue',
            position: 1,
            parent_choice_id: 0,
            choices: [],
          },
        ],
      }),
    ];

    const skippedFieldNames = getSkippedFormPrefillFieldNamesFromSearch(
      fields,
      '?cf_subject=Need%20help&ticket_type=Website%20Issue',
    );

    expect(skippedFieldNames).toEqual([]);
  });

  it('ignores unknown query params and deduplicates repeated known names', () => {
    const fields = [
      makeFreshdeskField({ name: 'cf_subject', type: 'custom_text' }),
      makeFreshdeskField({ name: 'cf_requested_count', type: 'custom_number' }),
    ];

    const skippedFieldNames = getSkippedFormPrefillFieldNamesFromSearch(
      fields,
      '?unknown=value&unknown=second&cf_requested_count=13&cf_requested_count=14',
    );

    expect(skippedFieldNames).toEqual(['cf_requested_count']);
  });
});

describe('getPrefillFieldSummaries', () => {
  it('returns customer-facing labels and statuses in form order', () => {
    const fields = [
      makeFreshdeskField({ name: 'ticket_type', label_for_customers: 'Type' }),
      makeFreshdeskField({
        name: 'cf_subject',
        label_for_customers: 'Subject',
      }),
    ];

    const summaries = getPrefillFieldSummaries(
      fields,
      { cf_subject: 'Need help' },
      ['ticket_type', 'unknown'],
    );

    expect(summaries).toEqual([
      { name: 'ticket_type', label: 'Type', status: 'skipped' },
      { name: 'cf_subject', label: 'Subject', status: 'applied' },
    ]);
  });

  it('uses custom object field labels and deduplicates repeated names', () => {
    const fields = [
      makeCustomObjectField({ name: 'title', label: 'Publication Title' }),
      makeCustomObjectField({
        name: 'research_area',
        label: 'Research Area',
      }),
    ];

    const summaries = getPrefillFieldSummaries(
      fields,
      { title: 'Publication title' },
      ['research_area', 'research_area'],
    );

    expect(summaries).toEqual([
      { name: 'title', label: 'Publication Title', status: 'applied' },
      { name: 'research_area', label: 'Research Area', status: 'skipped' },
    ]);
  });
});

describe('getPrefillAlertState', () => {
  it('returns an info alert when all prefill fields were applied', () => {
    expect(
      getPrefillAlertState([
        { name: 'cf_subject', label: 'Subject', status: 'applied' },
      ]),
    ).toEqual({
      variant: 'info',
      heading: 'Some of your fields were prefilled',
      text: 'Please review the fields below, confirm the prefilled values, and complete any remaining required fields before submitting.',
    });
  });

  it('returns a warning alert when all prefill fields were skipped', () => {
    expect(
      getPrefillAlertState([
        { name: 'ticket_type', label: 'Type', status: 'skipped' },
      ]),
    ).toEqual({
      variant: 'warning',
      heading: 'Some prefilled values could not be applied',
      text: 'Please review the fields below and enter any missing information before submitting.',
    });
  });

  it('returns a mixed warning alert when some fields were applied and some skipped', () => {
    expect(
      getPrefillAlertState([
        { name: 'cf_subject', label: 'Subject', status: 'applied' },
        { name: 'ticket_type', label: 'Type', status: 'skipped' },
      ]),
    ).toEqual({
      variant: 'warning',
      heading:
        'Some fields were prefilled, and some values could not be applied',
      text: 'Please review the fields below, confirm the prefilled values, and complete any missing information before submitting.',
    });
  });

  it('returns null when there are no prefill fields to report', () => {
    expect(getPrefillAlertState([])).toBeNull();
  });
});

describe('clearPrefillUrl', () => {
  it('removes query params while preserving the current path and hash', () => {
    const originalUrl = window.location.href;

    try {
      window.history.replaceState(
        {},
        '',
        '/help/get-help?cf_subject=Need%20help#form',
      );

      clearPrefillUrl();

      expect(window.location.pathname).toBe('/help/get-help');
      expect(window.location.search).toBe('');
      expect(window.location.hash).toBe('#form');
    } finally {
      window.history.replaceState({}, '', originalUrl);
    }
  });
});

describe('getDynamicSectionSelectionsFromPrefill', () => {
  it('returns prefilled values for section-driving dropdowns', () => {
    const fields = [
      makeFreshdeskField({
        name: 'ticket_type',
        type: 'default_ticket_type',
        has_section: true,
      }),
      makeFreshdeskField({
        name: 'cf_request_type',
        type: 'custom_dropdown',
        has_section: true,
      }),
      makeFreshdeskField({ name: 'cf_project_name', type: 'custom_text' }),
    ];

    const sectionSelections = getDynamicSectionSelectionsFromPrefill(fields, {
      ticket_type: 'Website Issue',
      cf_request_type: 'Access',
      cf_project_name: 'Ignored',
    });

    expect(sectionSelections).toEqual({
      ticket_type: 'Website Issue',
      cf_request_type: 'Access',
    });
  });

  it('ignores fields without sections or without prefilled values', () => {
    const fields = [
      makeFreshdeskField({
        name: 'ticket_type',
        type: 'default_ticket_type',
        has_section: true,
      }),
      makeFreshdeskField({
        name: 'cf_request_type',
        type: 'custom_dropdown',
      }),
    ];

    const sectionSelections = getDynamicSectionSelectionsFromPrefill(fields, {
      cf_request_type: 'Access',
    });

    expect(sectionSelections).toEqual({});
  });
});

describe('date prefill', () => {
  const fields = [
    makeFreshdeskField({ name: 'publication', type: 'custom_date' }),
    makeCustomObjectField({ name: 'date', type: 'DATE' }),
  ];

  it.each([
    '2026-11-18',
    '11/18/2026',
    ' 11/18/2026 ',
  ])('accepts %s for both form types', (value) => {
    const search = new URLSearchParams({
      publication: value,
      date: value,
    }).toString();
    expect(getFormPrefillResultFromSearch(fields, search)).toEqual({
      prefillValues: { publication: '2026-11-18', date: '2026-11-18' },
      skippedFieldNames: [],
    });
  });

  it.each([
    '2026-02-29',
    '02/30/2026',
    '2026-13-01',
    '2026-00-01',
    '2026-01-00',
    '0000-01-01',
    'tomorrow',
    '18/11/2026',
  ])('skips invalid date %s', (value) => {
    expect(
      getFormPrefillResultFromSearch(
        fields,
        new URLSearchParams({ publication: value }).toString(),
      ),
    ).toEqual({
      prefillValues: {},
      skippedFieldNames: ['publication'],
    });
  });

  it('accepts leap days', () => {
    expect(
      getFormPrefillValuesFromSearch(fields, '?publication=2024-02-29'),
    ).toEqual({ publication: '2024-02-29' });
  });
});
