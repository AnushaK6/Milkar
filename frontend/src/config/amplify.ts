import { Amplify } from 'aws-amplify';
import { awsConfig } from './aws';

export function configureAmplify() {
  Amplify.configure({
    Auth: {
      Cognito: {
        userPoolId: awsConfig.userPoolId,
        userPoolClientId: awsConfig.userPoolClientId,
        loginWith: {
          email: true,
        },
      },
    },
  });
}
