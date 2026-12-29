import { useRequestStore } from '../stores/requestStore';
import { getCompanyById } from '../data/companies';
import { BackupError, mergeLearning, mergeRequests, parseBackup } from './backup';
import {
  getCompanyStats,
  getLearningEntries,
  setRestoredLearningEntries,
} from './learning';
import type { Backup } from './backup';
import type { LearningEntry } from '../types';

export interface RestoreSummary {
  added: number;
  updated: number;
  skipped: number;
  learningChanged: number;
}

export function previewRestore(backup: Backup): RestoreSummary {
  const { added, updated, skipped } = mergeRequests(
    useRequestStore.getState().requests,
    backup.requests,
  );
  const { changed } = mergeLearning(getLearningEntries(), backup.learning);
  return { added, updated, skipped, learningChanged: changed };
}

/**
 * Validate and merge a backup into the current browser data.
 * The whole file is validated before anything is written.
 */
export function restoreBackup(text: string | Backup): RestoreSummary {
  // Re-parse a previewed backup too, so every restore goes through validation.
  const backup = typeof text === 'string'
    ? parseBackup(text)
    : parseBackup(JSON.stringify(text));

  const previousRequests = useRequestStore.getState().requests;
  const previousLearning: LearningEntry[] = [...getLearningEntries()];
  const merged = mergeRequests(previousRequests, backup.requests);
  const learning = mergeLearning(previousLearning, backup.learning);
  const requestsChanged = merged.added > 0 || merged.updated > 0;
  const summary: RestoreSummary = {
    added: merged.added,
    updated: merged.updated,
    skipped: merged.skipped,
    learningChanged: learning.changed,
  };

  let learningApplied = false;
  let requestsApplied = false;
  try {
    if (learning.changed > 0) {
      setRestoredLearningEntries(learning.learning);
      learningApplied = true;
    }
    if (requestsChanged) {
      requestsApplied = true;
      useRequestStore.setState({ requests: merged.requests });

      // Zustand silently skips persistence if browser storage is unavailable.
      const persisted = localStorage.getItem('il-consumer-agent-requests');
      const saved: unknown = persisted ? JSON.parse(persisted) : null;
      const savedRequests = (saved as { state?: { requests?: unknown } } | null)?.state?.requests;
      if (JSON.stringify(savedRequests) !== JSON.stringify(merged.requests)) {
        throw new Error('Restored requests were not persisted');
      }
    }
  } catch (error) {
    if (requestsApplied) {
      try {
        useRequestStore.setState({ requests: previousRequests });
      } catch (rollbackError) {
        console.error('Could not roll back restored requests:', rollbackError);
      }
    }
    if (learningApplied) {
      try {
        setRestoredLearningEntries(previousLearning);
      } catch (rollbackError) {
        console.error('Could not roll back restored learning data:', rollbackError);
      }
      for (const companyId of new Set(learning.learning.map(e => e.companyId))) {
        const company = getCompanyById(companyId);
        if (company) company.stats = getCompanyStats(companyId);
      }
    }
    console.error('Backup restore failed:', error);
    throw new BackupError('לא ניתן לשמור את הגיבוי בדפדפן. ייתכן שאין מספיק מקום אחסון או שהאחסון חסום.');
  }

  return summary;
}
