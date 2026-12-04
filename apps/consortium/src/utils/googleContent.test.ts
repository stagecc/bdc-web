import {
  fetchGoogleDoc,
  fetchGoogleSheetValuesBySheetId,
  hasGoogleCredentials,
} from '@bdc/google-api';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadGoogleDocTabs } from './loadGoogleDocTabs';
import { loadMembersFromSheet } from './loadMembersFromSheet';

vi.mock('@bdc/google-api', () => ({
  fetchGoogleDoc: vi.fn(),
  fetchGoogleSheetValuesBySheetId: vi.fn(),
  hasGoogleCredentials: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(hasGoogleCredentials).mockReturnValue(true);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('Google content loading', () => {
  it('preserves document tabs, child routes, text formatting and links', async () => {
    vi.mocked(fetchGoogleDoc).mockResolvedValue({
      tabs: [
        {
          tabProperties: { title: 'BDC RFC 42' },
          documentTab: {
            body: {
              content: [
                {
                  paragraph: {
                    elements: [
                      {
                        textRun: {
                          content: 'Read this',
                          textStyle: {
                            bold: true,
                            link: { url: 'https://example.org' },
                          },
                        },
                      },
                    ],
                  },
                },
              ],
            },
          },
          childTabs: [
            {
              tabProperties: { title: 'Details' },
              documentTab: { body: { content: [] } },
            },
          ],
        },
      ],
    });
    const tabs = await loadGoogleDocTabs('doc-id');
    expect(tabs[0].id).toBe('bdc-rfc-42');
    expect(tabs[0].content).toContain('[**Read this**](https://example.org)');
    expect(tabs[0].children[0].slug).toBe('details');
  });

  it('keeps member visibility and email opt-out flags from sheet values', async () => {
    vi.mocked(fetchGoogleSheetValuesBySheetId).mockResolvedValue([
      [
        '',
        'Ada',
        'Lovelace',
        'ada@example.invalid',
        'No',
        'Team',
        'Org',
        'Researcher',
        '',
        '',
        'Complete',
        'No',
      ],
      [
        '',
        'Grace',
        'Hopper',
        'grace@example.invalid',
        'Yes',
        'Team',
        'Org',
        'Researcher',
        '',
        '',
        'Complete',
        'Yes',
      ],
      [],
    ]);
    const members = await loadMembersFromSheet();
    expect(members).toHaveLength(2);
    expect(members[0]).toMatchObject({
      hideFromDirectory: true,
      consortiumWideEmailOptOut: true,
    });
    expect(members[1]).toMatchObject({
      hideFromDirectory: false,
      consortiumWideEmailOptOut: false,
    });
    expect(fetchGoogleSheetValuesBySheetId).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(Number),
      {
        startRowIndex: 1,
        startColumnIndex: 0,
        endColumnIndex: 12,
      },
    );
  });

  it('logs failures and returns empty collections without rejecting sync', async () => {
    vi.mocked(fetchGoogleDoc).mockRejectedValue(new Error('Docs unavailable'));
    vi.mocked(fetchGoogleSheetValuesBySheetId).mockRejectedValue(
      new Error('Sheets unavailable'),
    );
    await expect(loadGoogleDocTabs('doc-id')).resolves.toEqual([]);
    await expect(loadMembersFromSheet()).resolves.toEqual([]);
    expect(console.error).toHaveBeenCalledTimes(2);
  });

  it('does not fetch when credentials are absent', async () => {
    vi.clearAllMocks();
    vi.mocked(hasGoogleCredentials).mockReturnValue(false);
    await expect(loadGoogleDocTabs('doc-id')).resolves.toEqual([]);
    await expect(loadMembersFromSheet()).resolves.toEqual([]);
    expect(fetchGoogleDoc).not.toHaveBeenCalled();
    expect(fetchGoogleSheetValuesBySheetId).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledTimes(2);
  });
});
