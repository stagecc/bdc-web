const origin = process.env.AUTH_ORIGIN;
if (
  !origin ||
  new URL(origin).origin !== origin ||
  !origin.startsWith('https://')
) {
  throw new Error(
    'Set AUTH_ORIGIN to the HTTPS site origin, without a trailing slash.',
  );
}
if (!/^[a-f0-9]{64}$/i.test(process.env.AUTH_SESSION_SECRET || '')) {
  throw new Error(
    'Set AUTH_SESSION_SECRET to 32 cryptographically random bytes encoded as hex.',
  );
}
for (const name of ['COGNITO_ISSUER', 'COGNITO_DOMAIN']) {
  const value = process.env[name];
  if (
    !value ||
    !URL.canParse(value) ||
    !value.startsWith('https://') ||
    value.endsWith('/') ||
    new URL(value).search ||
    new URL(value).hash ||
    (name === 'COGNITO_DOMAIN' && new URL(value).origin !== value)
  ) {
    throw new Error(
      `Set ${name} to an HTTPS URL, without a trailing slash, query, or fragment.`,
    );
  }
}
if (!/^[a-z0-9]+$/i.test(process.env.COGNITO_CLIENT_ID || '')) {
  throw new Error('Set COGNITO_CLIENT_ID to your Cognito app client ID.');
}
