export interface ProjectBackup {
  file: Blob;
  savedAt: number;
}

function withBackupStore<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('cueplay-backup', 1);
    open.onupgradeneeded = () => { open.result.createObjectStore('projects'); };
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      try {
        const transaction = db.transaction('projects', mode);
        const request = operation(transaction.objectStore('projects'));
        transaction.oncomplete = () => { db.close(); resolve(request.result); };
        transaction.onabort = () => { db.close(); reject(transaction.error); };
      } catch (error) {
        db.close();
        reject(error);
      }
    };
  });
}

export const readBackup = () =>
  withBackupStore<ProjectBackup | undefined>('readonly', store => store.get('latest'));

export const writeBackup = (backup: ProjectBackup) =>
  withBackupStore('readwrite', store => store.put(backup, 'latest'));
