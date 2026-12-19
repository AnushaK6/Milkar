// Fill these in after deploying the SAM stack (see docs/manual-setup.md)
export const awsConfig = {
  region: import.meta.env.VITE_AWS_REGION || 'ap-southeast-2',
  userPoolId: import.meta.env.VITE_USER_POOL_ID || '',
  userPoolClientId: import.meta.env.VITE_USER_POOL_CLIENT_ID || '',
  apiUrl: import.meta.env.VITE_API_URL || '',
};
