import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {
  WALLET_AUTO_LOCK_MS,
  createVault,
  unlockVault,
  recoverVault,
  encryptWalletRecord,
  decryptWalletRecord,
  formatWalletRemaining,
  getWalletRemainingMs
} from '../../src/vault.ts';

test('Wallet lifecycle: create, lock, unlock, encrypt, decrypt, and recover', async () => {
  const password = 'CorrectHorseBatteryStaple123!';
  const newPassword = 'NewSecretPassword456!';
  const clientId = '00000000-0000-0000-0000-000000000001';
  const secretData = {
    customer_id: '26VMC001',
    name: 'Arun Kumar',
    password: 'ClientInitialPassword789#',
    notes: 'Confidential borrower note'
  };

  // 1. Create Vault
  const {key, metadata, recoveryCode} = await createVault(password);
  assert.equal(metadata.v, 1);
  assert.equal(metadata.kdf, 'PBKDF2-SHA256');
  assert.equal(metadata.iterations, 600000);
  assert.ok(metadata.salt);
  assert.ok(metadata.wrappedKey);
  assert.ok(metadata.recoveryWrappedKey);
  assert.ok(recoveryCode);

  // 2. Encrypt & Decrypt Record
  const envelope = await encryptWalletRecord(key, clientId, secretData);
  assert.equal(envelope.v, 1);
  assert.ok(envelope.iv);
  assert.ok(envelope.ciphertext);

  const decrypted = await decryptWalletRecord(key, clientId, envelope);
  assert.deepEqual(decrypted, secretData);

  // 3. Unlock with correct password
  const unlockedKey = await unlockVault(password, metadata);
  const decrypted2 = await decryptWalletRecord(unlockedKey, clientId, envelope);
  assert.deepEqual(decrypted2, secretData);

  // 4. Unlock with wrong password must throw
  await assert.rejects(
    async () => {
      await unlockVault('WrongPasswordHere!', metadata);
    },
    /Wallet password is incorrect/
  );

  // 5. Decrypt with wrong clientId context (AAD mismatch) must throw
  const wrongClientId = '00000000-0000-0000-0000-000000000002';
  await assert.rejects(async () => {
    await decryptWalletRecord(key, wrongClientId, envelope);
  });

  // 6. Recovery with recovery code
  const {key: recoveredKey, metadata: updatedMetadata} = await recoverVault(
    recoveryCode,
    newPassword,
    metadata
  );
  assert.equal(updatedMetadata.v, 1);
  const decryptedAfterRecovery = await decryptWalletRecord(recoveredKey, clientId, envelope);
  assert.deepEqual(decryptedAfterRecovery, secretData);

  // 7. Unlocking with old password must now fail on updatedMetadata
  await assert.rejects(async () => {
    await unlockVault(password, updatedMetadata);
  });

  // 8. Unlocking with new password succeeds on updatedMetadata
  const newUnlockedKey = await unlockVault(newPassword, updatedMetadata);
  const decryptedWithNewPw = await decryptWalletRecord(newUnlockedKey, clientId, envelope);
  assert.deepEqual(decryptedWithNewPw, secretData);
});

test('Secret wallet shows client login ID & password and locks strictly 10 minutes after unlocking', () => {
  assert.equal(WALLET_AUTO_LOCK_MS, 10 * 60 * 1000);
  const unlockTs = 1_796_550_000_000;
  assert.equal(getWalletRemainingMs(unlockTs, unlockTs), 600_000);
  assert.equal(getWalletRemainingMs(unlockTs, unlockTs + 9 * 60 * 1000 + 45_000), 15_000);
  assert.equal(getWalletRemainingMs(unlockTs, unlockTs + 10 * 60 * 1000), 0);
  assert.equal(getWalletRemainingMs(unlockTs, unlockTs + 12 * 60 * 1000), 0);
  assert.equal(getWalletRemainingMs(null, unlockTs), 0);

  assert.equal(formatWalletRemaining(600_000), '10:00');
  assert.equal(formatWalletRemaining(15_000), '00:15');
  assert.equal(formatWalletRemaining(0), '00:00');

  const vaultPanelCode = readFileSync(resolve('src/VaultPanel.tsx'), 'utf8');
  assert.match(vaultPanelCode, /ID:\s*\{loginId\}/);
  assert.match(vaultPanelCode, /Password:\s*<code>\{savedPassword\}<\/code>/);
  assert.match(vaultPanelCode, /Client login ID/);
  assert.match(vaultPanelCode, /Client ID password/);
  assert.match(vaultPanelCode, /locks automatically 10 minutes after unlocking/);
  assert.match(vaultPanelCode, /No login created yet/);
  assert.match(vaultPanelCode, /Login active · reset to store password/);
  assert.match(vaultPanelCode, /onManageCredentials\(c\)/);
  assert.doesNotMatch(vaultPanelCode, /five minutes without activity/);

  const appCode = readFileSync(resolve('src/App.tsx'), 'utf8');
  assert.match(appCode, /Secret wallet locked automatically 10 minutes after unlocking/);
  assert.match(appCode, /unlockedAt=\{vaultUnlockedAt\}/);
  assert.match(appCode, /onManageCredentials=\{c => open\('credentials', c\.id\)\}/);
  assert.doesNotMatch(appCode, /5 \* 60 \* 1000/);
});
