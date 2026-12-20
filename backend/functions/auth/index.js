// Cognito triggers.
//
//  PreSignUp_ExternalProvider — first sign-in with Google. If someone already
//    has an email/password account with the same (Google-verified) email, link
//    the Google identity to it, so it's one person with one Milkar profile and
//    one set of events. Cognito then fails this one sign-in attempt with
//    "Already found an entry for username"; the web app retries automatically
//    and the user lands in their existing account.
//  PostConfirmation — create the Milkar profile row (never overwrites one).
const { CognitoIdentityProviderClient, ListUsersCommand, AdminLinkProviderForUserCommand } = require('@aws-sdk/client-cognito-identity-provider');
const { db } = require('/opt/nodejs/utils');

const cognito = new CognitoIdentityProviderClient({ region: process.env.REGION });

const linkToExistingUser = async (event) => {
  const attrs = event.request.userAttributes || {};
  const email = (attrs.email || '').toLowerCase();
  // Only trust an email Google says it verified
  if (!email || String(attrs.email_verified) !== 'true') return;

  // userName looks like "google_1234567890" — provider name + its user id
  const [providerRaw, ...rest] = event.userName.split('_');
  const providerUserId = rest.join('_');
  const providerName = providerRaw.toLowerCase() === 'google' ? 'Google' : providerRaw;

  const found = await cognito.send(new ListUsersCommand({
    UserPoolId: event.userPoolId,
    Filter: `email = "${email.replace(/"/g, '')}"`,
    Limit: 10,
  }));
  const native = (found.Users || []).find((u) => u.UserStatus !== 'EXTERNAL_PROVIDER');
  if (!native) return;

  await cognito.send(new AdminLinkProviderForUserCommand({
    UserPoolId: event.userPoolId,
    DestinationUser: { ProviderName: 'Cognito', ProviderAttributeValue: native.Username },
    SourceUser: { ProviderName: providerName, ProviderAttributeName: 'Cognito_Subject', ProviderAttributeValue: providerUserId },
  }));
  console.log('Linked', providerName, 'identity to existing user');
};

const createProfile = async (event) => {
  const a = event.request.userAttributes || {};
  const { sub, email, name } = a;
  await db.put(process.env.USERS_TABLE, {
    userId: sub,
    email: (email || '').toLowerCase(),
    name: name || (email || 'Friend').split('@')[0],
    phone: a.phone_number || null,
    preferredLanguage: a['custom:preferred_language'] || 'en',
    phoneVisibility: a['custom:phone_visibility'] || 'admins',
    createdAt: new Date().toISOString(),
  }).catch((e) => {
    // db.put has no condition here; failures shouldn't block sign-up
    console.warn('Profile create failed:', e.message);
  });
};

exports.handler = async (event) => {
  const source = event.triggerSource || '';

  if (source === 'PreSignUp_ExternalProvider') {
    // Google has verified the address: no confirmation code needed
    event.response.autoConfirmUser = true;
    if (String(event.request.userAttributes?.email_verified) === 'true') event.response.autoVerifyEmail = true;
    try { await linkToExistingUser(event); } catch (e) { console.warn('Link skipped:', e.name, e.message); }
    return event;
  }

  if (source.startsWith('PreSignUp')) return event;

  if (source.startsWith('PostConfirmation')) {
    const existing = await db.get(process.env.USERS_TABLE, { userId: event.request.userAttributes.sub }).catch(() => ({}));
    if (!existing?.Item) await createProfile(event);
    return event;
  }

  return event;
};
