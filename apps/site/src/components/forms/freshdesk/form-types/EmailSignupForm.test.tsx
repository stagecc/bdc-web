import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import EmailSignupForm, {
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
});
