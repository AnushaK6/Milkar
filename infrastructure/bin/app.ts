#!/usr/bin/env node
import 'source-map-support/register';
import * as cdk from 'aws-cdk-lib';
import { MilkarStack } from '../lib/milkar-stack';

const app = new cdk.App();

new MilkarStack(app, 'MilkarStack', {
  env: {
    // CloudShell sets these automatically from the active session
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION || 'ap-southeast-2',
  },
  description: 'Milkar — Volunteer Event Task Manager',
});
