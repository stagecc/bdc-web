import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import DynamicCustomObjectForm from './DynamicCustomObjectForm';
import DynamicForm from './DynamicForm';

describe('form-level descriptions', () => {
  it('wires only the Freshdesk ticket form description to the form aria-describedby', () => {
    const { container } = render(
      <DynamicForm
        fields={[]}
        formId="123"
        fdDescription="Freshdesk supplied description for the ticket form."
        formType="get_help"
        submitUrl="/api/forms"
        recaptchaSiteKey="test-key"
      />,
    );

    const form = container.querySelector('form');
    expect(form).not.toBeNull();

    const describedBy = form?.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();

    const freshdeskDescription = screen.getByText(
      'Freshdesk supplied description for the ticket form.',
    );

    expect(describedBy).toBe(freshdeskDescription.id);
    expect(describedBy).toBe('fd-id_123');
  });

  it('wires only the Freshdesk custom object description to the form aria-describedby', () => {
    const { container } = render(
      <DynamicCustomObjectForm
        fields={[]}
        fdDescription="Freshdesk supplied description for the custom object form."
        schemaId={101}
        submitUrl="/api/forms"
        recaptchaSiteKey="test-key"
      />,
    );

    const form = container.querySelector('form');
    expect(form).not.toBeNull();

    const describedBy = form?.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();

    const freshdeskDescription = screen.getByText(
      'Freshdesk supplied description for the custom object form.',
    );

    expect(describedBy).toBe(freshdeskDescription.id);
    expect(describedBy).toBe('fd-id_101');
  });
});
