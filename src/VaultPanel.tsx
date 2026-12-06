import {useCallback, useEffect, useRef, useState} from 'react';
import {
  WALLET_AUTO_LOCK_MS,
  createVault,
  unlockVault,
  recoverVault,
  decryptWalletRecord,
  encryptWalletRecord,
  formatWalletRemaining,
  getWalletRemainingMs
} from './vault';
import {date, rpc, runWithAuthRetry, supabase} from './api';
import type {Client, VaultRow, VaultItem} from './types';
import {ErrorText} from './Auth';

export function VaultPanel({
  row,
  setRow,
  keyValue,
  setKey,
  unlockedAt = null,
  clients,
  refreshedAt = '',
  onChanged,
  onManageCredentials
}: {
  row: VaultRow | null;
  setRow: (r: VaultRow) => void;
  keyValue: CryptoKey | null;
  setKey: (k: CryptoKey | null) => void;
  unlockedAt?: number | null;
  clients: Client[];
  refreshedAt?: string;
  onChanged: () => void | Promise<void>;
  onManageCredentials?: (client: Client) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [loadingRecords, setLoadingRecords] = useState(false);
  const [recordsReady, setRecordsReady] = useState(false);
  const [error, setError] = useState('');
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [recovery, setRecovery] = useState('');
  const [records, setRecords] = useState<Record<string, Record<string, string>>>({});
  const [notesDrafts, setNotesDrafts] = useState<Record<string, string>>({});
  const [failedIds, setFailedIds] = useState<string[]>([]);
  const [copiedClientId, setCopiedClientId] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());

  const decryptSeq = useRef(0);
  const mountedRef = useRef(true);
  const keyRef = useRef(keyValue);
  const dirtyDraftsRef = useRef<Set<string>>(new Set());
  keyRef.current = keyValue;

  const clear = useCallback(() => {
    decryptSeq.current++;
    dirtyDraftsRef.current.clear();
    setKey(null);
    setRecords({});
    setNotesDrafts({});
    setFailedIds([]);
    setRecordsReady(false);
    setLoadingRecords(false);
    setRecovery('');
  }, [setKey]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      decryptSeq.current++;
    };
  }, []);

  useEffect(() => {
    if (!keyValue) {
      decryptSeq.current++;
      dirtyDraftsRef.current.clear();
      setRecords({});
      setNotesDrafts({});
      setFailedIds([]);
      setRecordsReady(false);
      setLoadingRecords(false);
      setRecovery('');
    }
  }, [keyValue]);

  const load = useCallback(async (key: CryptoKey) => {
    const seq = ++decryptSeq.current;
    setLoadingRecords(true);
    setError('');
    try {
      const items = await runWithAuthRetry<VaultItem[]>(async () => {
        const res = await supabase
          .from('finance_vault_items')
          .select('client_id,envelope');
        return {
          data: (res.data || []) as VaultItem[],
          error: res.error
            ? {message: res.error.message, code: res.error.code, status: res.status}
            : null
        };
      }, true);
      if (seq !== decryptSeq.current || !mountedRef.current || keyRef.current !== key) return;

      const out: Record<string, Record<string, string>> = {};
      const failed: string[] = [];
      for (const item of items) {
        if (seq !== decryptSeq.current || !mountedRef.current || keyRef.current !== key) return;
        try {
          out[item.client_id] = await decryptWalletRecord(key, item.client_id, item.envelope);
        } catch (e) {
          failed.push(item.client_id);
          console.error('Failed to decrypt record for client ' + item.client_id, e);
        }
      }
      if (seq !== decryptSeq.current || !mountedRef.current || keyRef.current !== key) return;

      setRecords(out);
      setFailedIds(failed);
      setNotesDrafts(prev => {
        const next: Record<string, string> = {};
        for (const [cid, rec] of Object.entries(out)) {
          next[cid] = dirtyDraftsRef.current.has(cid) && cid in prev ? prev[cid] : rec.notes || '';
        }
        for (const cid of dirtyDraftsRef.current) {
          if (!(cid in next) && cid in prev) {
            next[cid] = prev[cid];
          }
        }
        return next;
      });
      setRecordsReady(true);
      if (failed.length > 0) {
        setError(
          `Warning: ${failed.length} client record(s) could not be decrypted. Saving is disabled for those rows so existing credentials are not overwritten.`
        );
      }
    } catch (e) {
      if (seq === decryptSeq.current && mountedRef.current && keyRef.current === key) {
        setError(e instanceof Error ? e.message : 'Unable to load encrypted records.');
      }
    } finally {
      if (seq === decryptSeq.current && mountedRef.current) {
        setLoadingRecords(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!keyValue || !unlockedAt) return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, [keyValue, unlockedAt]);

  async function copyCredentials(clientId: string, loginId: string, password: string) {
    try {
      await navigator.clipboard.writeText(`Login ID: ${loginId}\nPassword: ${password}`);
      setCopiedClientId(clientId);
      setTimeout(() => {
        setCopiedClientId(cur => (cur === clientId ? '' : cur));
      }, 2000);
    } catch {
      setError('Unable to copy automatically; select and copy the visible ID and password.');
    }
  }

  useEffect(() => {
    if (keyValue) {
      void load(keyValue);
    }
  }, [keyValue, refreshedAt, clients.length, load]);

  async function unlock(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    setBusy(true);
    setError('');
    try {
      if (!row) {
        const result = await createVault(String(f.get('password')));
        const saved = await rpc<VaultRow>('finance_save_vault_metadata', {
          p_envelope: result.metadata
        });
        setRow(saved);
        setRecovery(result.recoveryCode);
        setKey(result.key);
      } else if (recoveryMode) {
        const result = await recoverVault(
          String(f.get('recovery')),
          String(f.get('password')),
          row.envelope
        );
        const saved = await rpc<VaultRow>('finance_save_vault_metadata', {
          p_envelope: result.metadata,
          p_expected_updated_at: row.updated_at
        });
        setRow(saved);
        setRecoveryMode(false);
        setKey(result.key);
      } else {
        const key = await unlockVault(String(f.get('password')), row.envelope);
        setKey(key);
      }
      form.reset();
    } catch (e) {
      clear();
      setError((e as Error).message);
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }

  return (
    <>
      <div className="page-intro">
        <div>
          <p className="eyebrow">YOUR PRIVATE RECORDS</p>
          <h1>Secret wallet.</h1>
          <p className="muted">
            A separate password. Encrypted before your records leave this device.
          </p>
        </div>
        {keyValue && (
          <div style={{display: 'flex', gap: 10, flexWrap: 'wrap'}}>
            <button
              type="button"
              className="button secondary"
              disabled={busy || loadingRecords}
              onClick={() => void load(keyValue)}
            >
              {loadingRecords ? 'Decrypting…' : 'Sync wallet'}
            </button>
            <button type="button" className="button secondary" onClick={clear}>
              Lock wallet
            </button>
          </div>
        )}
      </div>
      {!keyValue ? (
        <section className="panel narrow">
          <h2>
            {!row
              ? 'Set up your wallet'
              : recoveryMode
              ? 'Recover your wallet'
              : 'Wallet is locked'}
          </h2>
          <p className="muted">
            Use a separate wallet password with at least 12 characters. It is never sent to Supabase.
          </p>
          <form onSubmit={unlock}>
            {recoveryMode && (
              <label>
                Recovery code
                <input name="recovery" type="password" required autoComplete="off" />
              </label>
            )}
            <label>
              {!row || recoveryMode ? 'New wallet password' : 'Wallet password'}
              <input
                name="password"
                type="password"
                minLength={12}
                maxLength={256}
                autoComplete={!row || recoveryMode ? 'new-password' : 'current-password'}
                required
              />
            </label>
            <button type="submit" className="button primary" disabled={busy}>
              {busy
                ? 'Unlocking…'
                : !row
                ? 'Create encrypted wallet'
                : recoveryMode
                ? 'Recover wallet'
                : 'Unlock wallet'}
            </button>
          </form>
          {row && (
            <button
              type="button"
              className="text-button"
              onClick={() => {
                setRecoveryMode(!recoveryMode);
                setError('');
              }}
            >
              {recoveryMode ? 'Use wallet password' : 'Use recovery code'}
            </button>
          )}
          <ErrorText message={error} />
        </section>
      ) : (
        <>
          <div className="notice success">
            Wallet unlocked. It locks automatically 10 minutes after unlocking
            {unlockedAt
              ? ` (${formatWalletRemaining(
                  getWalletRemainingMs(unlockedAt, nowMs, WALLET_AUTO_LOCK_MS)
                )} remaining)`
              : ''}{' '}
            and when you leave this browser tab, even if you do not lock it manually.
          </div>
          {recovery && (
            <div className="notice recovery">
              <strong>Save your recovery kit now.</strong>
              <p>
                This code can unlock your wallet. Store it privately outside this application. We cannot recover it for you.
              </p>
              <button
                type="button"
                className="button secondary"
                onClick={() => {
                  download('velmurugan-wallet-recovery.json', {
                    application: 'Velmurugan Capital',
                    version: 1,
                    recoveryCode: recovery,
                    createdAt: new Date().toISOString()
                  });
                  setRecovery('');
                }}
              >
                Download recovery kit
              </button>
            </div>
          )}
          <section className="panel">
            <div className="panel-head">
              <h2>
                Encrypted client records
                {loadingRecords && <small> · Decrypting…</small>}
              </h2>
              <span className="badge">Only the financer</span>
            </div>
            {clients.length === 0 ? (
              <p className="empty">Create a client to add private details.</p>
            ) : !recordsReady && loadingRecords ? (
              <p className="empty">Decrypting your saved client records…</p>
            ) : (
              clients.map(c => {
                const isCorrupt = failedIds.includes(c.id);
                const rec = records[c.id];
                const loginId = (rec?.customer_id || c.customer_code || '').trim();
                const savedPassword = rec?.password || '';
                return (
                <details key={c.id} className="wallet-record">
                  <summary className="wallet-record-summary">
                    <span className="wallet-record-client">
                      <strong>{c.name}</strong>
                      <span className="wallet-cred-pill">ID: {loginId}</span>
                    </span>
                    <span className="wallet-record-creds">
                      {loadingRecords && !recordsReady ? (
                        <span className="wallet-cred-status">Decrypting…</span>
                      ) : isCorrupt ? (
                        <span className="wallet-cred-status is-warning">Could not decrypt</span>
                      ) : savedPassword ? (
                        <>
                          <span className="wallet-cred-pill is-password">
                            Password: <code>{savedPassword}</code>
                          </span>
                          <button
                            type="button"
                            className="wallet-copy-btn"
                            onClick={e => {
                              e.preventDefault();
                              e.stopPropagation();
                              void copyCredentials(c.id, loginId, savedPassword);
                            }}
                          >
                            {copiedClientId === c.id ? 'Copied' : 'Copy'}
                          </button>
                        </>
                      ) : (
                        <>
                          <span className="wallet-cred-status">
                            {c.auth_user_id
                              ? 'Login active · reset to store password'
                              : 'No login created yet'}
                          </span>
                          {onManageCredentials && (
                            <button
                              type="button"
                              className="wallet-copy-btn wallet-action-btn"
                              onClick={e => {
                                e.preventDefault();
                                e.stopPropagation();
                                onManageCredentials(c);
                              }}
                            >
                              {c.auth_user_id ? 'Reset password' : 'Create login'}
                            </button>
                          )}
                        </>
                      )}
                    </span>
                  </summary>
                  <form
                    onSubmit={async e => {
                      e.preventDefault();
                      if (!recordsReady || isCorrupt) return;
                      setBusy(true);
                      setError('');
                      try {
                        const notes = notesDrafts[c.id] ?? records[c.id]?.notes ?? '';
                        const record = {
                          ...records[c.id],
                          name: c.name,
                          customer_id: c.customer_code,
                          notes
                        };
                        await rpc('finance_save_vault_item', {
                          p_client: c.id,
                          p_envelope: await encryptWalletRecord(keyValue, c.id, record)
                        });
                        dirtyDraftsRef.current.delete(c.id);
                        if (mountedRef.current && keyRef.current) {
                          setRecords(r => ({...r, [c.id]: record}));
                          setNotesDrafts(prev => ({...prev, [c.id]: notes}));
                        }
                        await onChanged();
                      } catch (e) {
                        setError((e as Error).message);
                      } finally {
                        if (mountedRef.current) setBusy(false);
                      }
                    }}
                  >
                    {isCorrupt && (
                      <ErrorText message="This client's existing encrypted record could not be decrypted. Saving is disabled so stored credentials are preserved." />
                    )}
                    <div className="wallet-cred-grid">
                      <label>
                        Client login ID
                        <input
                          type="text"
                          readOnly
                          value={loginId}
                          autoComplete="off"
                          onFocus={e => e.currentTarget.select()}
                        />
                      </label>
                      <label>
                        Client ID password
                        <input
                          type="text"
                          readOnly
                          value={
                            savedPassword ||
                            (c.auth_user_id
                              ? 'Not stored in wallet yet (click Reset password to set & save)'
                              : 'No login created yet (click Create login)')
                          }
                          autoComplete="off"
                          onFocus={e => e.currentTarget.select()}
                        />
                      </label>
                    </div>
                    <div style={{display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap'}}>
                      {savedPassword ? (
                        <>
                          <button
                            type="button"
                            className="button secondary small"
                            onClick={() => void copyCredentials(c.id, loginId, savedPassword)}
                          >
                            {copiedClientId === c.id ? 'Copied ID & password' : 'Copy ID & password'}
                          </button>
                          <small>Client signs in with Login ID ({loginId}) and this password.</small>
                        </>
                      ) : (
                        <small>
                          {c.auth_user_id
                            ? 'This client login was created without a wallet copy (old passwords are one-way hashed). Resetting the password saves it here.'
                            : 'This client does not have a login account yet. Create a login to set and store their password.'}
                        </small>
                      )}
                      {onManageCredentials && (
                        <button
                          type="button"
                          className="button secondary small"
                          onClick={() => onManageCredentials(c)}
                        >
                          {c.auth_user_id ? 'Reset password' : 'Create login'}
                        </button>
                      )}
                    </div>
                    <label>
                      Private notes
                      <textarea
                        name="notes"
                        disabled={busy || !recordsReady || isCorrupt}
                        value={notesDrafts[c.id] ?? records[c.id]?.notes ?? ''}
                        onChange={e => {
                          const nextVal = e.currentTarget.value;
                          dirtyDraftsRef.current.add(c.id);
                          setNotesDrafts(prev => ({...prev, [c.id]: nextVal}));
                        }}
                        maxLength={20000}
                      />
                    </label>
                    <button type="submit" className="button secondary" disabled={busy || !recordsReady || isCorrupt}>
                      Save encrypted notes
                    </button>
                    <small>
                      Saved record encrypted in Supabase · {date(c.created_at)}
                    </small>
                  </form>
                </details>
                );
              })
            )}
            <ErrorText message={error} />
          </section>
        </>
      )}
    </>
  );
}

export function download(name: string, value: unknown) {
  const blob = new Blob([JSON.stringify(value, null, 2)], {type: 'application/json'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
