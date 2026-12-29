import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { RequestTracker } from './RequestTracker';
import { useRequestStore } from '../stores/requestStore';
import {
  configureLearningStorage,
  createLocalStorage,
  LEARNING_STORAGE_KEY,
} from '../services/learning';
import { parseBackup, serializeBackup } from '../services/backup';
import type { Request } from '../types';

const imported: Request = {
  id: 'imported',
  companyId: 'hot',
  scenario: 'cancellation',
  userDescription: 'בקשה משוחזרת',
  draftContent: '',
  draftContentHe: '',
  status: 'draft',
  currentEscalationLevel: 0,
  createdAt: '2026-12-28T08:00:00Z',
  updatedAt: '2026-12-28T08:00:00Z',
  replies: [],
  statusHistory: [],
  tags: [],
  costEstimate: 0.5,
};

function choose(content: string) {
  const input = screen.getByLabelText('בחירת קובץ גיבוי');
  fireEvent.change(input, {
    target: { files: [new File([content], 'backup.json', { type: 'application/json' })] },
  });
}

beforeEach(() => {
  localStorage.clear();
  useRequestStore.setState({ requests: [] });
  configureLearningStorage(createLocalStorage(LEARNING_STORAGE_KEY, localStorage));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('backup panel in the request tracker', () => {
  it('lets an empty tracker preview, cancel and confirm a restore', async () => {
    render(<RequestTracker />);
    expect(screen.getByRole('button', { name: 'הורדת גיבוי' })).toBeDisabled();

    const text = serializeBackup([imported], []);
    choose(text);
    await screen.findByRole('button', { name: 'אישור שחזור' });
    expect(useRequestStore.getState().requests).toEqual([]);

    fireEvent.click(screen.getByRole('button', { name: 'ביטול' }));
    expect(screen.queryByRole('button', { name: 'אישור שחזור' })).not.toBeInTheDocument();
    expect(useRequestStore.getState().requests).toEqual([]);

    choose(text);
    fireEvent.click(await screen.findByRole('button', { name: 'אישור שחזור' }));
    expect(useRequestStore.getState().requests).toEqual([imported]);
    expect(screen.getByText(/בקשה משוחזרת/)).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('השחזור הושלם');

    choose(text);
    expect(await screen.findByRole('button', { name: 'אישור שחזור' })).toBeDisabled();
  });

  it('shows an error for an invalid file and clears any previous preview', async () => {
    render(<RequestTracker />);
    choose(serializeBackup([imported], []));
    await screen.findByRole('button', { name: 'אישור שחזור' });

    choose('invalid');
    expect(await screen.findByRole('alert')).toHaveTextContent('JSON');
    expect(screen.queryByRole('button', { name: 'אישור שחזור' })).not.toBeInTheDocument();
    expect(useRequestStore.getState().requests).toEqual([]);
  });

  it('downloads a valid backup of the current requests', async () => {
    useRequestStore.setState({ requests: [imported] });
    let downloaded: Blob | undefined;
    const create = vi.fn((blob: Blob | MediaSource) => {
      downloaded = blob as Blob;
      return 'blob:backup';
    });
    vi.stubGlobal('URL', Object.assign(class extends URL {}, {
      createObjectURL: create,
      revokeObjectURL: vi.fn(),
    }));

    let filename = '';
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      filename = this.download;
    });

    render(<RequestTracker />);
    fireEvent.click(screen.getByRole('button', { name: 'הורדת גיבוי' }));

    expect(create).toHaveBeenCalledOnce();
    expect(filename).toMatch(/^il-consumer-agent-backup-\d{4}-\d{2}-\d{2}\.json$/);
    expect(downloaded).toBeDefined();
    const content = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(downloaded!);
    });
    expect(parseBackup(content).requests).toEqual([imported]);
  });
});
