import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {api, broadcastWorkspaceChange, date, rpc, rpcRead} from './api';
import {ErrorText} from './Auth';
import type {Profile} from './types';

type FinancerAccount = {
  user_id: string;
  email: string;
  active: boolean;
  is_primary: boolean;
  is_self: boolean;
  created_at: string | null;
  active_sessions: number;
  last_verified_at: string | null;
};

export function AdministratorPanel({
  profile,
  onNotify
}: {
  profile?: Profile | null;
  onNotify?: (message: string) => void;
}) {
  const isPrimary = Boolean(profile?.is_primary);
  const [busy, setBusy] = useState(false);
  const [financersLoading, setFinancersLoading] = useState(false);
  const [financers, setFinancers] = useState<FinancerAccount[]>([]);
  const [listError, setListError] = useState('');
  const [error, setError] = useState('');
  const [created, setCreated] = useState('');
  const [sessionMsg, setSessionMsg] = useState('');
  const [sessionError, setSessionError] = useState('');

  const loadFinancers = useCallback(async () => {
    if (!isPrimary) {
      setFinancers([]);
      return;
    }
    setFinancersLoading(true);
    setListError('');
    try {
      const rows = await rpcRead<FinancerAccount[]>('finance_list_financers');
      setFinancers(Array.isArray(rows) ? rows : []);
    } catch (cause) {
      setListError(cause instanceof Error ? cause.message : 'Unable to load financer access list.');
    } finally {
      setFinancersLoading(false);
    }
  }, [isPrimary]);

  useEffect(() => {
    void loadFinancers();
  }, [loadFinancers]);

  async function createAdministrator(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const email = String(values.get('email')).trim().toLowerCase();
    const password = String(values.get('password'));
    setError('');
    setCreated('');
    if (password !== values.get('confirm')) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      await api('create-owner', {email, password});
      form.reset();
      setCreated(email);
      onNotify?.(`Financer access created for ${email}.`);
      await loadFinancers();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Administrator creation failed.');
    } finally {
      setBusy(false);
    }
  }

  async function toggleFinancerAccess(account: FinancerAccount) {
    setBusy(true);
    setListError('');
    try {
      await rpc('finance_set_financer_active', {
        p_user: account.user_id,
        p_active: !account.active
      });
      onNotify?.(
        account.active
          ? `Revoked access for ${account.email} and terminated active sessions.`
          : `Restored financer access for ${account.email}.`
      );
      broadcastWorkspaceChange();
      await loadFinancers();
    } catch (cause) {
      setListError(cause instanceof Error ? cause.message : 'Unable to update access.');
    } finally {
      setBusy(false);
    }
  }

  async function revokeOtherDevices() {
    setBusy(true);
    setSessionMsg('');
    setSessionError('');
    try {
      const count = await rpc<number>('finance_revoke_other_sessions');
      const msg =
        count > 0
          ? `Signed out ${count} other session(s) across trusted devices.`
          : 'No other active sessions found.';
      setSessionMsg(msg);
      onNotify?.(msg);
      await loadFinancers();
    } catch (cause) {
      setSessionError(cause instanceof Error ? cause.message : 'Unable to lock other sessions.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <div className="panel-head">
        <h2>
          Financer access & sessions{' '}
          <small>{isPrimary ? 'Primary administrator control' : 'Co-financer account'}</small>
        </h2>
        <button
          type="button"
          className="button secondary small"
          disabled={busy}
          onClick={() => void revokeOtherDevices()}
        >
          Lock other devices
        </button>
      </div>
      <div className="panel-body">
        {sessionMsg && (
          <div className="notice success" role="status" style={{marginBottom: 16}}>
            {sessionMsg}
          </div>
        )}
        <ErrorText message={sessionError} />
        {!isPrimary ? (
          <p className="muted" style={{lineHeight: 1.6}}>
            Signed in as co-financer ({profile?.email || 'verified'}). You can manage clients, loans, and repayments. Adding/revoking financers and full-ledger purge are reserved for the Primary Administrator.
          </p>
        ) : (
          <>
            <p className="muted" style={{marginBottom: 18, lineHeight: 1.6}}>
              Only the Primary Administrator can add or revoke co-financers. Co-financers verify every new sign-in via their own email OTP and cannot purge the ledger or create extra admin accounts.
            </p>

            <div className="financer-directory">
              <div className="financer-directory-head">
                <strong>Authorized financer accounts</strong>
                {financersLoading && <small className="muted">Refreshing…</small>}
              </div>
              <ErrorText message={listError} />
              <div className="financer-list">
                {financers.map(account => (
                  <div key={account.user_id} className="financer-row">
                    <div>
                      <div style={{display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap'}}>
                        <strong>{account.email}</strong>
                        <span className={'badge ' + (account.is_primary ? '' : 'warm')}>
                          {account.is_primary ? 'Primary' : 'Co-financer'}
                        </span>
                        <span className={'badge ' + (account.active ? '' : 'warm')}>
                          {account.active ? 'Active' : 'Revoked'}
                        </span>
                      </div>
                      <small className="muted">
                        {account.created_at ? `Added ${date(account.created_at)} · ` : ''}Active sessions: {account.active_sessions}
                        {account.last_verified_at ? ` · Verification valid until ${date(account.last_verified_at)}` : ''}
                      </small>
                    </div>
                    {!account.is_primary && !account.is_self && (
                      <button
                        type="button"
                        className={'button small ' + (account.active ? 'danger-outline' : 'secondary')}
                        disabled={busy}
                        onClick={() => void toggleFinancerAccess(account)}
                      >
                        {account.active ? 'Revoke access' : 'Restore access'}
                      </button>
                    )}
                  </div>
                ))}
                {!financersLoading && financers.length === 0 && !listError && (
                  <p className="muted" style={{fontSize: 13}}>No financer records returned.</p>
                )}
              </div>
            </div>

            <form onSubmit={createAdministrator} style={{marginTop: 22}}>
              <fieldset disabled={busy} className="fields">
                <label>
                  New financer email
                  <input name="email" type="email" autoComplete="off" required maxLength={254} placeholder="partner@company.com" />
                </label>
                <label>
                  Temporary password (12+ chars)
                  <input name="password" type="password" autoComplete="new-password" required minLength={12} maxLength={128} />
                </label>
                <label>
                  Confirm password
                  <input name="confirm" type="password" autoComplete="new-password" required minLength={12} maxLength={128} />
                </label>
              </fieldset>
              <ErrorText message={error} />
              {created && (
                <p role="status" className="notice success" style={{marginTop: 12}}>
                  Co-financer access created for {created}. They must verify their sign-in via email code before seeing records.
                </p>
              )}
              <button type="submit" className="button primary" disabled={busy} style={{marginTop: 14}}>
                {busy ? 'Creating…' : 'Create co-financer'}
              </button>
            </form>
          </>
        )}
      </div>
    </section>
  );
}
