const { writeFileSync, readdirSync, unlinkSync } = require('node:fs');
function frontendEnvironment(env) {
  const origin = new URL(env.PUBLIC_ORIGIN);
  const localHttp =
    origin.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
  if (
    origin.origin !== env.PUBLIC_ORIGIN ||
    (origin.protocol !== 'https:' && !localHttp)
  )
    throw new Error(
      'PUBLIC_ORIGIN must be an HTTPS origin or HTTP loopback origin without a trailing slash',
    );
  if (env.KEYCLOAK_URL !== 'https://dev-k8s.treetracker.org/keycloak')
    throw new Error('Only dev Keycloak is allowed');
  if (!/^[\w-]+$/.test(env.KEYCLOAK_CLIENT_ID || ''))
    throw new Error('Public Keycloak client ID is required');
  const config = {
    REACT_APP_DOMAIN_API_ROOT: origin.origin,
    REACT_APP_API_ROOT: origin.origin,
    REACT_APP_KEYCLOAK_URL: env.KEYCLOAK_URL,
    REACT_APP_KEYCLOAK_REALM: env.KEYCLOAK_REALM,
    REACT_APP_KEYCLOAK_CLIENT_ID: env.KEYCLOAK_CLIENT_ID,
    REACT_APP_SHARE_APP_BASE: 'https://dev-beta-admin.treetracker.org',
    REACT_APP_WEBMAP_DOMAIN: 'https://dev.treetracker.org',
    REACT_APP_ENABLE_CAPTURE_MATCHING: 'false',
    REACT_APP_ENABLE_MESSAGING: 'false',
    REACT_APP_ENABLE_REGIONS: 'false',
    REACT_APP_ENABLE_TOOLTIPS: 'true',
    REACT_APP_ENABLE_STAKEHOLDERS: 'false',
  };
  // Legacy services are deliberately not connected to shared dev write APIs.
  for (const name of [
    'EARNINGS',
    'GROWER_QUERY_API',
    'IMAGES_API',
    'MESSAGING',
    'QUERY_API',
    'REPORTING_API',
    'REGION_API',
    'STAKEHOLDER_API',
    'TREETRACKER_API',
    'WALLET_API',
  ])
    config['REACT_APP_' + name + '_ROOT'] =
      origin.origin + '/legacy/' + name.toLowerCase();
  return (
    Object.entries(config)
      .map(([key, value]) => `${key}=${value}`)
      .join('\n') + '\n'
  );
}
if (require.main === module) {
  for (const file of readdirSync('.'))
    if (file.startsWith('.env')) unlinkSync(file);
  writeFileSync('.env.production', frontendEnvironment(process.env));
}
module.exports = { frontendEnvironment };
