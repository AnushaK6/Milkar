import { Amplify } from 'aws-amplify';
import { awsConfig } from './aws';

const COGNITO_DOMAIN = `milkar-auth.auth.${awsConfig.region}.amazoncognito.com`;
const REDIRECT_URLS = [
  'http://localhost:5173',
  'http://localhost:4173',
  'https://main.d4dnlouhizx2x.amplifyapp.com',
];

export function configureAmplify() {
  Amplify.configure({
    Auth: {
      Cognito: {
        userPoolId: awsConfig.userPoolId,
        userPoolClientId: awsConfig.userPoolClientId,
        loginWith: {
          email: true,
          oauth: {
            domain: COGNITO_DOMAIN,
            scopes: ['email', 'openid', 'profile'],
            redirectSignIn: REDIRECT_URLS,
            redirectSignOut: REDIRECT_URLS,
            responseType: 'code',
          },
        },
      },
    },
  });
}
