import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import EmailSignupForm, {
  getEmailSignupPrefillResultFromSearch,
  getEmailSignupPrefillValuesFromSearch,
} from './EmailSignupForm';

const originalUrl = window.location.href;

describe('getEmailSignupPrefillValuesFromSearch', () => {
  it('returns trimmed name and email values from the query string', () => {
    expect(
      getEmailSignupPrefillValuesFromSearch(
        '?name=%20Jane%20Doe%20&email=jane@example.com&unknown=value',
      ),
    ).toEqual({
      name: 'Jane Doe',
      email: 'jane@example.com',
    });
  });

  it('uses the last repeated value and skips blank fields', () => {
    expect(
      getEmailSignupPrefillValuesFromSearch(
        '?name=%20%20%20&email=first@example.com&email=second@example.com',
      ),
    ).toEqual({
      email: 'second@example.com',
    });
  });
});

describe('getEmailSignupPrefillResultFromSearch', () => {
  it('keeps name prefill but skips invalid email and reports a warning state', () => {
    expect(
      getEmailSignupPrefillResultFromSearch(
        '?name=Jane%20Doe&email=not-an-email',
      ),
    ).toEqual({
      prefillValues: {
        name: 'Jane Doe',
      },
      hasInvalidEmailPrefill: true,
    });
  });

  it('treats the last repeated email value as authoritative', () => {
    expect(
      getEmailSignupPrefillResultFromSearch(
        '?email=not-an-email&email=jane@example.com',
      ),
    ).toEqual({
      prefillValues: {
        email: 'jane@example.com',
      },
      hasInvalidEmailPrefill: false,
    });
  });
});

describe('EmailSignupForm', () => {
  afterEach(() => {
    window.history.replaceState({}, '', originalUrl);
  });

  it('prefills the form from query parameters on mount', async () => {
    window.history.replaceState(
      {},
      '',
      '/stay-connected?name=%20Jane%20Doe%20&email=jane@example.com',
    );

    render(
      <EmailSignupForm
        submitUrl="https://example.com/join"
        recaptchaSiteKey="site-key"
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Name')).toHaveValue('Jane Doe');
      expect(screen.getByLabelText('Email *')).toHaveValue('jane@example.com');
    });
  });

  it('shows a warning and leaves email blank when the prefilled email is invalid', async () => {
    window.history.replaceState(
      {},
      '',
      '/stay-connected?name=Jane%20Doe&email=not-an-email',
    );

    render(
      <EmailSignupForm
        submitUrl="https://example.com/join"
        recaptchaSiteKey="site-key"
      />,
    );

    await waitFor(() => {
      expect(screen.getByLabelText('Name')).toHaveValue('Jane Doe');
      expect(screen.getByLabelText('Email *')).toHaveValue('');
    });

    expect(
      screen.getByText(
        "The email in this link wasn't valid, so it wasn't prefilled. Please enter your email address manually.",
      ),
    ).toBeInTheDocument();
  });
});
