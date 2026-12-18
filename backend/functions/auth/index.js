// Post-confirmation trigger — creates a user record in DynamoDB after Cognito confirms sign-up
const { db } = require('/opt/nodejs/utils');

exports.handler = async (event) => {
  const { sub, email, name } = event.request.userAttributes;
  const preferredLanguage = event.request.userAttributes['custom:preferred_language'] || 'en';
  const phoneVisibility = event.request.userAttributes['custom:phone_visibility'] || 'admins';

  await db.put(process.env.USERS_TABLE, {
    userId: sub,
    email,
    name: name || email.split('@')[0],
    phone: event.request.userAttributes.phone_number || null,
    preferredLanguage,
    phoneVisibility,
    createdAt: new Date().toISOString(),
  });

  return event;
};
