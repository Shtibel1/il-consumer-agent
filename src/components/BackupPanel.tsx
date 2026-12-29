import { useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { format, parseISO } from 'date-fns';
import { useRequestStore } from '../stores/requestStore';
import { getLearningEntries } from '../services/learning';
import { BackupError, MAX_BACKUP_BYTES, parseBackup, serializeBackup } from '../services/backup';
import type { Backup } from '../services/backup';
import { previewRestore, restoreBackup } from '../services/restoreBackup';
import styles from './BackupPanel.module.css';

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new BackupError('לא ניתן לקרוא את הקובץ'));
    reader.onabort = () => reject(new BackupError('קריאת הקובץ בוטלה'));
    reader.readAsText(file, 'utf-8');
  });
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof BackupError ? error.message : fallback;
}

export function BackupPanel() {
  const requests = useRequestStore(state => state.requests);
  const inputRef = useRef<HTMLInputElement>(null);
  const readId = useRef(0);
  const [preview, setPreview] = useState<Backup | null>(null);
  const [reading, setReading] = useState(false);
  const [message, setMessage] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const handleExport = () => {
    setMessage(null);
    try {
      const now = new Date();
      const content = serializeBackup(useRequestStore.getState().requests, getLearningEntries(), now);
      const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
      if (blob.size > MAX_BACKUP_BYTES) {
        throw new BackupError('הגיבוי גדול מדי לשחזור כקובץ יחיד (עד 10 MB)');
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'il-consumer-agent-backup-' + format(now, 'yyyy-MM-dd') + '.json';
      document.body.appendChild(link);
      try {
        link.click();
      } finally {
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      setMessage({ kind: 'success', text: 'קובץ הגיבוי הוכן להורדה' });
    } catch (error) {
      setMessage({ kind: 'error', text: errorMessage(error, 'יצירת הגיבוי נכשלה') });
    }
  };

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    const id = ++readId.current;
    setPreview(null);
    setMessage(null);
    setReading(true);
    try {
      if (file.size > MAX_BACKUP_BYTES) {
        throw new BackupError('קובץ הגיבוי גדול מדי (עד 10 MB)');
      }
      const backup = parseBackup(await readFile(file));
      if (id === readId.current) setPreview(backup);
    } catch (error) {
      if (id === readId.current) {
        setMessage({ kind: 'error', text: errorMessage(error, 'לא ניתן לקרוא את הקובץ') });
      }
    } finally {
      if (id === readId.current) setReading(false);
    }
  };

  const handleRestore = () => {
    if (!preview) return;
    try {
      const result = restoreBackup(preview);
      setPreview(null);
      setMessage({
        kind: 'success',
        text: 'השחזור הושלם: נוספו ' + result.added + ' בקשות, עודכנו ' + result.updated
          + ', דולגו ' + result.skipped + '. רשומות למידה שנוספו או עודכנו: ' + result.learningChanged + '.',
      });
    } catch (error) {
      setMessage({ kind: 'error', text: errorMessage(error, 'שחזור הגיבוי נכשל') });
    }
  };

  const summary = preview ? previewRestore(preview) : null;
  const canExport = requests.length > 0 || getLearningEntries().length > 0;

  return (
    <section className={styles.panel} aria-labelledby="backup-panel-title">
      <div className={styles.header}>
        <div>
          <h2 id="backup-panel-title">גיבוי ושחזור</h2>
          <p className={styles.hint}>
            הבקשות נשמרות בדפדפן הזה בלבד. קובץ הגיבוי אינו מוצפן ומכיל את תוכן הפניות;
            שמרו עליו במקום בטוח. השחזור מתבצע במכשיר שלכם ואינו מעלה את הקובץ לשרת.
          </p>
        </div>
        <div className={styles.buttons}>
          <button type="button" className="btn-secondary" onClick={handleExport} disabled={!canExport}>
            הורדת גיבוי
          </button>
          <button type="button" className="btn-secondary" onClick={() => inputRef.current?.click()} disabled={reading}>
            שחזור מקובץ גיבוי
          </button>
          <input
            ref={inputRef}
            type="file"
            accept=".json,application/json"
            aria-label="בחירת קובץ גיבוי"
            hidden
            onChange={handleFile}
          />
        </div>
      </div>

      {reading && <p role="status">קורא את קובץ הגיבוי...</p>}

      {preview && summary && (
        <div className={styles.preview} aria-live="polite">
          <p>
            גיבוי מיום {format(parseISO(preview.exportedAt), 'dd/MM/yyyy HH:mm')}:
            {' '}{summary.added} בקשות חדשות, {summary.updated} בקשות שיעודכנו,
            {' '}{summary.skipped} בקשות שיישארו כפי שהן.
            {' '}רשומות למידה חדשות או מעודכנות: {summary.learningChanged}.
          </p>
          <p className={styles.hint}>
            בקשות קיימות לא יימחקו. כאשר אותה בקשה קיימת גם בדפדפן וגם בגיבוי, תישמר הגרסה העדכנית יותר.
          </p>
          <div className={styles.buttons}>
            <button
              type="button"
              className="btn-primary"
              onClick={handleRestore}
              disabled={summary.added + summary.updated + summary.learningChanged === 0}
            >
              אישור שחזור
            </button>
            <button type="button" className="btn-secondary" onClick={() => setPreview(null)}>
              ביטול
            </button>
          </div>
        </div>
      )}

      {message && (
        <p
          className={message.kind === 'error' ? styles.error : styles.success}
          role={message.kind === 'error' ? 'alert' : 'status'}
        >
          {message.text}
        </p>
      )}
    </section>
  );
}
