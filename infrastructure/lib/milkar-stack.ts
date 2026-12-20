import * as cdk from 'aws-cdk-lib';
import { Construct } from 'constructs';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import * as apigwv2Integrations from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as apigwv2Auth from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as sfn from 'aws-cdk-lib/aws-stepfunctions';
import * as sfnTasks from 'aws-cdk-lib/aws-stepfunctions-tasks';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as path from 'path';

// Resolve paths relative to the monorepo root (works from both src/lib and dist/lib)
const PKG_ROOT = path.resolve(__dirname, '../../..');

export class MilkarStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    // ─── Cognito User Pool ──────────────────────────────────────────────
    const userPool = new cognito.UserPool(this, 'UserPool', {
      userPoolName: 'milkar-users',
      selfSignUpEnabled: true,
      signInAliases: { email: true },
      autoVerify: { email: true },
      standardAttributes: {
        fullname: { required: true, mutable: true },
        phoneNumber: { required: false, mutable: true },
      },
      customAttributes: {
        preferred_language: new cognito.StringAttribute({ mutable: true }),
        phone_visibility: new cognito.StringAttribute({ mutable: true }),
      },
      passwordPolicy: {
        minLength: 8,
        requireUppercase: false,
        requireLowercase: false,
        requireDigits: false,
        requireSymbols: false,
      },
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    // Read before the client so it can list Google as a sign-in option
    const googleClientId = this.node.tryGetContext('googleClientId') as string | undefined;

    const userPoolClient = new cognito.UserPoolClient(this, 'UserPoolClient', {
      userPool,
      supportedIdentityProviders: [
        cognito.UserPoolClientIdentityProvider.COGNITO,
        ...(googleClientId ? [cognito.UserPoolClientIdentityProvider.GOOGLE] : []),
      ],
      userPoolClientName: 'milkar-web',
      generateSecret: false,
      authFlows: {
        userPassword: true,
        userSrp: true,
        adminUserPassword: true,
      },
      preventUserExistenceErrors: true,
      oAuth: {
        flows: { authorizationCodeGrant: true },
        scopes: [cognito.OAuthScope.EMAIL, cognito.OAuthScope.OPENID, cognito.OAuthScope.PROFILE],
        callbackUrls: [
          'http://localhost:5173',
          'http://localhost:4173',
          'https://main.d4dnlouhizx2x.amplifyapp.com',
        ],
        logoutUrls: [
          'http://localhost:5173',
          'http://localhost:4173',
          'https://main.d4dnlouhizx2x.amplifyapp.com',
        ],
      },
    });

    // Cognito hosted-UI domain — required for OAuth / Google sign-in redirect
    userPool.addDomain('MilkarDomain', {
      cognitoDomain: { domainPrefix: 'milkar-auth' },
    });

    // Google IdP. The client ID is not secret and lives in cdk.json context
    // (googleClientId) so every deploy keeps Google sign-in. The client secret
    // is read from Secrets Manager (secret "milkar/google-oauth", JSON field
    // "clientSecret") through a CloudFormation dynamic reference, so it never
    // appears in the template or in git. -c googleClientSecret=... still works.
    const googleClientSecret = this.node.tryGetContext('googleClientSecret') as string | undefined;
    const googleSecretName = (this.node.tryGetContext('googleSecretName') as string | undefined) || 'milkar/google-oauth';
    if (googleClientId) {
      const googleProvider = new cognito.UserPoolIdentityProviderGoogle(this, 'GoogleProvider', {
        userPool,
        clientId: googleClientId,
        clientSecretValue: googleClientSecret
          ? cdk.SecretValue.unsafePlainText(googleClientSecret)
          : cdk.SecretValue.secretsManager(googleSecretName, { jsonField: 'clientSecret' }),
        scopes: ['email', 'profile', 'openid'],
        attributeMapping: {
          email: cognito.ProviderAttribute.GOOGLE_EMAIL,
          fullname: cognito.ProviderAttribute.GOOGLE_NAME,
          // lets the sign-up trigger link to an existing account only when
          // Google has verified the address
          custom: { email_verified: cognito.ProviderAttribute.other('email_verified') },
        },
      });
      userPoolClient.node.addDependency(googleProvider);
    }

    // ─── DynamoDB Tables ────────────────────────────────────────────────
    const usersTable = new dynamodb.Table(this, 'UsersTable', {
      tableName: 'milkar-users',
      partitionKey: { name: 'userId', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    const eventsTable = new dynamodb.Table(this, 'EventsTable', {
      tableName: 'milkar-events',
      partitionKey: { name: 'eventId', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'ttl', // event data expires ~6 months after the event
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    const membersTable = new dynamodb.Table(this, 'MembersTable', {
      tableName: 'milkar-members',
      partitionKey: { name: 'eventId', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'userId', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'ttl', // event data expires ~6 months after the event
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });
    membersTable.addGlobalSecondaryIndex({
      indexName: 'userId-index',
      partitionKey: { name: 'userId', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });

    const tasksTable = new dynamodb.Table(this, 'TasksTable', {
      tableName: 'milkar-tasks',
      partitionKey: { name: 'taskId', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'ttl',
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });
    tasksTable.addGlobalSecondaryIndex({
      indexName: 'eventId-index',
      partitionKey: { name: 'eventId', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });

    const claimsTable = new dynamodb.Table(this, 'ClaimsTable', {
      tableName: 'milkar-claims',
      partitionKey: { name: 'taskId', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'userId', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    const updatesTable = new dynamodb.Table(this, 'UpdatesTable', {
      tableName: 'milkar-updates',
      partitionKey: { name: 'updateId', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'ttl',
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });
    updatesTable.addGlobalSecondaryIndex({
      indexName: 'targetId-index',
      partitionKey: { name: 'targetId', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });
    // A person's notifications, newest first (replaces a full-table scan).
    // DynamoDB adds one GSI per deploy; the eventId index follows next deploy.
    updatesTable.addGlobalSecondaryIndex({
      indexName: 'userId-createdAt-index',
      partitionKey: { name: 'userId', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'createdAt', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });
    if (this.node.tryGetContext('eventIndex') !== 'off') {
      // An event's announcements, newest first
      updatesTable.addGlobalSecondaryIndex({
        indexName: 'eventId-createdAt-index',
        partitionKey: { name: 'eventId', type: dynamodb.AttributeType.STRING },
        sortKey: { name: 'createdAt', type: dynamodb.AttributeType.STRING },
        projectionType: dynamodb.ProjectionType.ALL,
      });
    }

    const translationsTable = new dynamodb.Table(this, 'TranslationsTable', {
      tableName: 'milkar-translations',
      partitionKey: { name: 'cacheKey', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    const expensesTable = new dynamodb.Table(this, 'ExpensesTable', {
      tableName: 'milkar-expenses',
      partitionKey: { name: 'expenseId', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'ttl', // event data expires ~6 months after the event
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });
    expensesTable.addGlobalSecondaryIndex({
      indexName: 'taskId-index',
      partitionKey: { name: 'taskId', type: dynamodb.AttributeType.STRING },
      projectionType: dynamodb.ProjectionType.ALL,
    });

    // ─── S3 Media Bucket ────────────────────────────────────────────────
    const mediaBucket = new s3.Bucket(this, 'MediaBucket', {
      bucketName: `milkar-media-${this.account}`,
      cors: [{
        allowedHeaders: ['*'],
        allowedMethods: [s3.HttpMethods.GET, s3.HttpMethods.PUT, s3.HttpMethods.POST],
        allowedOrigins: ['*'],
        maxAge: 3000,
      }],
      lifecycleRules: [{
        id: 'ExpireEventMedia',
        prefix: 'events/',
        expiration: cdk.Duration.days(180),
      }],
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    // Let Amazon Transcribe read voice uploads and write transcripts back into
    // the same bucket — without this service-principal policy, transcription jobs
    // start but fail on S3 access.
    mediaBucket.addToResourcePolicy(new iam.PolicyStatement({
      sid: 'TranscribeServiceAccess',
      principals: [new iam.ServicePrincipal('transcribe.amazonaws.com')],
      actions: ['s3:GetObject', 's3:PutObject'],
      resources: [`${mediaBucket.bucketArn}/*`],
      conditions: {
        StringEquals: { 'aws:SourceAccount': this.account },
      },
    }));

    // ─── SNS Topic ──────────────────────────────────────────────────────
    const notificationsTopic = new sns.Topic(this, 'NotificationsTopic', {
      topicName: 'milkar-notifications',
    });

    // ─── Lambda Shared Layer ────────────────────────────────────────────
    const sharedLayer = new lambda.LayerVersion(this, 'SharedLayer', {
      layerVersionName: 'milkar-shared',
      code: lambda.Code.fromAsset(
        path.join(PKG_ROOT, 'backend/layers/shared'),
      ),
      compatibleRuntimes: [lambda.Runtime.NODEJS_20_X],
      description: 'Shared utilities and AWS SDK clients',
    });

    // ─── Lambda execution role ──────────────────────────────────────────
    const lambdaRole = new iam.Role(this, 'LambdaRole', {
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName('service-role/AWSLambdaBasicExecutionRole'),
      ],
    });

    lambdaRole.addToPolicy(new iam.PolicyStatement({
      actions: ['dynamodb:*'],
      resources: ['*'],
    }));
    lambdaRole.addToPolicy(new iam.PolicyStatement({
      // Tagging: a picture's face-check result is kept in its S3 tags
      actions: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject', 's3:GetObjectTagging', 's3:PutObjectTagging'],
      resources: [`${mediaBucket.bucketArn}/*`],
    }));
    lambdaRole.addToPolicy(new iam.PolicyStatement({
      // Deleting an event removes its files (events/<eventId>/...)
      actions: ['s3:ListBucket'],
      resources: [mediaBucket.bucketArn],
    }));
    lambdaRole.addToPolicy(new iam.PolicyStatement({
      actions: [
        'translate:TranslateText',
        'transcribe:StartTranscriptionJob', 'transcribe:GetTranscriptionJob',
        'polly:SynthesizeSpeech',
        'rekognition:DetectFaces', 'rekognition:DetectModerationLabels', // proof faces + unsafe-image check
        'textract:AnalyzeExpense', // receipt totals (SCP-denied on the Free plan; code falls back)
        'bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream',
      ],
      resources: ['*'],
    }));
    lambdaRole.addToPolicy(new iam.PolicyStatement({
      // GetEmailAddressInsights = SES email validation (checks an invitee's
      // address is real before we email it; the code falls back to DNS MX)
      actions: ['sns:Publish', 'ses:SendEmail', 'ses:SendRawEmail', 'ses:GetEmailAddressInsights'],
      resources: ['*'],
    }));
    lambdaRole.addToPolicy(new iam.PolicyStatement({
      actions: ['states:StartExecution', 'states:StopExecution'],
      resources: ['*'],
    }));
    // Reads hand untranslated strings to milkar-translations with an async
    // invoke (literal ARN: referencing the function would be circular)
    lambdaRole.addToPolicy(new iam.PolicyStatement({
      actions: ['lambda:InvokeFunction'],
      resources: [`arn:aws:lambda:${this.region}:${this.account}:function:milkar-translations`],
    }));
    lambdaRole.addToPolicy(new iam.PolicyStatement({
      actions: ['cognito-idp:AdminGetUser', 'cognito-idp:AdminUpdateUserAttributes', 'cognito-idp:AdminDeleteUser',
        // pre-sign-up trigger: link a Google sign-in to an existing account with the same email
        'cognito-idp:ListUsers', 'cognito-idp:AdminLinkProviderForUser'],
      // Use '*' to avoid a circular dependency: UserPool → AuthFn trigger → LambdaRole → UserPool ARN → UserPool
      resources: ['*'],
    }));

    // ─── Common Lambda environment variables ────────────────────────────
    const commonEnv = {
      USERS_TABLE: usersTable.tableName,
      EVENTS_TABLE: eventsTable.tableName,
      MEMBERS_TABLE: membersTable.tableName,
      TASKS_TABLE: tasksTable.tableName,
      CLAIMS_TABLE: claimsTable.tableName,
      UPDATES_TABLE: updatesTable.tableName,
      TRANSLATIONS_TABLE: translationsTable.tableName,
      EXPENSES_TABLE: expensesTable.tableName,
      MEDIA_BUCKET: mediaBucket.bucketName,
      REGION: this.region,
      NOTIFICATIONS_TOPIC_ARN: notificationsTopic.topicArn,
      SES_FROM_EMAIL: this.node.tryGetContext('sesFromEmail') || 'noreply@example.com',
      // Links in emails point here (cdk deploy -c appUrl=...)
      APP_URL: this.node.tryGetContext('appUrl') || 'https://main.d4dnlouhizx2x.amplifyapp.com',
      // Optional: contact email for the free MyMemory translation API, which
      // raises its daily quota from 5k to 50k chars (cdk deploy -c myMemoryEmail=...)
      MYMEMORY_EMAIL: this.node.tryGetContext('myMemoryEmail') || '',
      // NOTE: USER_POOL_ID / USER_POOL_CLIENT_ID are intentionally NOT here.
      // AuthFn is a Cognito trigger of the UserPool, so if its env referenced the
      // pool/client, CloudFormation would hit a circular dependency:
      // UserPool → AuthFn → UserPoolClient → UserPool. Only profileFn needs them,
      // and profileFn is not referenced by the UserPool.
    };

    const lambdaDefaults = {
      runtime: lambda.Runtime.NODEJS_20_X,
      layers: [sharedLayer],
      role: lambdaRole,
      environment: commonEnv,
      timeout: cdk.Duration.seconds(30),
      // Lambda CPU scales with memory: 1 GB roughly halves cold starts and
      // translation-heavy responses vs 256 MB, and stays well inside the free
      // tier's 400,000 GB-seconds a month.
      memorySize: 1024,
    };

    // ─── Step Functions state machine ───────────────────────────────────
    // Defined before Lambdas so ARN can be passed in as env var

    // Placeholder Lambda for the scheduler (defined later, referenced in SFN)
    const schedulerFn = new lambda.Function(this, 'SchedulerFn', {
      functionName: 'milkar-scheduler',
      handler: 'index.handler',
      code: lambda.Code.fromAsset(path.join(PKG_ROOT, 'backend/functions/scheduler')),
      ...lambdaDefaults,
      timeout: cdk.Duration.seconds(60),
      // Literal ARN (state machine name is fixed) — referencing the construct here
      // would create the cycle SchedulerFn → TaskLifecycle → SchedulerFn.
      environment: {
        ...commonEnv,
        STATE_MACHINE_ARN: `arn:aws:states:${this.region}:${this.account}:stateMachine:milkar-task-lifecycle`,
      },
    });

    // Task lifecycle: a loop of check → (act | wait) → check. The scheduler
    // Lambda decides each turn from the task as it is now (see
    // backend/layers/shared/nodejs/lifecycle.js), so claims, edits, re-dated
    // deadlines and cancellations are always respected.
    const checkTask = new sfnTasks.LambdaInvoke(this, 'CheckTaskStatus', {
      lambdaFunction: schedulerFn,
      // The execution input ({ taskId, eventId, runId }) is passed whole, so a
      // run started without a runId still works.
      payload: sfn.TaskInput.fromObject({ action: 'CHECK_STATUS', 'execInput.$': '$$.Execution.Input' }),
      payloadResponseOnly: true,
      resultPath: '$.check',
    });
    checkTask.addRetry({ errors: ['States.ALL'], maxAttempts: 3, interval: cdk.Duration.seconds(5), backoffRate: 2 });

    const lifecycleAction = (id: string, action: string) => {
      const step = new sfnTasks.LambdaInvoke(this, id, {
        lambdaFunction: schedulerFn,
        payload: sfn.TaskInput.fromObject({ action, 'execInput.$': '$$.Execution.Input' }),
        payloadResponseOnly: true,
        resultPath: sfn.JsonPath.DISCARD,
      });
      // Each milestone flag is set once (conditional write), so a retry never
      // sends the same notification twice.
      step.addRetry({ errors: ['States.ALL'], maxAttempts: 3, interval: cdk.Duration.seconds(5), backoffRate: 2 });
      return step;
    };

    const waitForNext = new sfn.Wait(this, 'WaitForNextMilestone', {
      time: sfn.WaitTime.secondsPath('$.check.waitSeconds'),
    });

    const route = new sfn.Choice(this, 'RouteByStatus')
      .when(sfn.Condition.stringEquals('$.check.status', 'WAIT'), waitForNext.next(checkTask))
      .when(sfn.Condition.stringEquals('$.check.status', 'SEND_APPROACHING'),
        lifecycleAction('SendApproaching', 'SEND_APPROACHING').next(checkTask))
      .when(sfn.Condition.stringEquals('$.check.status', 'SEND_REMINDER'),
        lifecycleAction('SendReminder', 'SEND_REMINDER').next(checkTask))
      .when(sfn.Condition.stringEquals('$.check.status', 'ESCALATE'),
        lifecycleAction('Escalate', 'ESCALATE').next(checkTask))
      .when(sfn.Condition.stringEquals('$.check.status', 'ESCALATE_ADMINS'),
        lifecycleAction('EscalateToAdmins', 'ESCALATE_ADMINS').next(checkTask))
      .otherwise(new sfn.Succeed(this, 'TaskComplete'));

    const stateMachine = new sfn.StateMachine(this, 'TaskLifecycle', {
      stateMachineName: 'milkar-task-lifecycle',
      definitionBody: sfn.DefinitionBody.fromChainable(checkTask.next(route)),
      // Standard workflows can run for a year; waits cost nothing, so tasks
      // with deadlines weeks or months away still get their reminders.
      timeout: cdk.Duration.days(365),
    });

    // ─── Event wrap-up workflow (Step Functions) ─────────────────────────
    // Ending an event: list the members → write each one's thank-you note in
    // parallel (Map, 5 at a time, each retried on its own) → money reminders.
    // The events Lambda starts it and returns at once; if it can't, it does
    // the same work inline (backend/layers/shared/nodejs/wrapup.js).
    const wrapupFn = new lambda.Function(this, 'WrapupFn', {
      functionName: 'milkar-wrapup',
      handler: 'index.handler',
      code: lambda.Code.fromAsset(path.join(PKG_ROOT, 'backend/functions/wrapup')),
      ...lambdaDefaults,
      timeout: cdk.Duration.seconds(60),
    });
    const wrapPrepare = new sfnTasks.LambdaInvoke(this, 'WrapUpListMembers', {
      lambdaFunction: wrapupFn,
      payload: sfn.TaskInput.fromObject({ action: 'prepare', 'eventId.$': '$.eventId' }),
      payloadResponseOnly: true,
    });
    const wrapMember = new sfnTasks.LambdaInvoke(this, 'WrapUpWriteNote', {
      lambdaFunction: wrapupFn,
      payload: sfn.TaskInput.fromObject({ action: 'member', 'eventId.$': '$.eventId', 'userId.$': '$.userId' }),
      payloadResponseOnly: true,
    });
    wrapMember.addRetry({ errors: ['States.ALL'], maxAttempts: 3, interval: cdk.Duration.seconds(2), backoffRate: 2 });
    // One member's note failing must not stop everyone else's
    wrapMember.addCatch(new sfn.Pass(this, 'WrapUpNoteSkipped'), { resultPath: '$.error' });
    const wrapEach = new sfn.Map(this, 'WrapUpEachMember', {
      itemsPath: '$.memberIds',
      maxConcurrency: 5,
      itemSelector: { 'eventId.$': '$.eventId', 'userId.$': '$$.Map.Item.Value' },
      resultPath: sfn.JsonPath.DISCARD,
    });
    wrapEach.itemProcessor(wrapMember);
    // Money reminders: one at the end, then again after 3, 7 and 14 days while
    // anything is still unsettled (the Lambda decides; see functions/wrapup).
    const firstMoneyRound = new sfn.Pass(this, 'WrapUpFirstMoneyRound', {
      result: sfn.Result.fromNumber(0), resultPath: '$.round',
    });
    const wrapSettle = new sfnTasks.LambdaInvoke(this, 'WrapUpMoneyReminders', {
      lambdaFunction: wrapupFn,
      payload: sfn.TaskInput.fromObject({ action: 'settle', 'eventId.$': '$.eventId', 'round.$': '$.round' }),
      payloadResponseOnly: true,
      resultPath: '$.settle',
    });
    wrapSettle.addRetry({ errors: ['States.ALL'], maxAttempts: 2 });
    const waitToRemindAgain = new sfn.Wait(this, 'WrapUpWaitToRemindAgain', {
      time: sfn.WaitTime.secondsPath('$.settle.waitSeconds'),
    });
    const nextMoneyRound = new sfn.Pass(this, 'WrapUpNextMoneyRound', {
      inputPath: '$.settle.nextRound', resultPath: '$.round',
    });
    const remindAgain = new sfn.Choice(this, 'WrapUpRemindAgain?')
      .when(sfn.Condition.booleanEquals('$.settle.again', true),
        waitToRemindAgain.next(nextMoneyRound).next(wrapSettle))
      .otherwise(new sfn.Succeed(this, 'WrapUpDone'));
    const wrapupMachine = new sfn.StateMachine(this, 'EventWrapUp', {
      stateMachineName: 'milkar-event-wrapup',
      definitionBody: sfn.DefinitionBody.fromChainable(
        wrapPrepare.next(wrapEach).next(firstMoneyRound).next(wrapSettle).next(remindAgain)),
      // Long enough for the last repeat reminder (3 + 7 + 14 days)
      timeout: cdk.Duration.days(30),
    });

    // Add STATE_MACHINE_ARN to all Lambda env after it's created
    const envWithSfn = {
      ...commonEnv,
      STATE_MACHINE_ARN: stateMachine.stateMachineArn,
      WRAPUP_STATE_MACHINE_ARN: wrapupMachine.stateMachineArn,
    };

    // ─── Lambda functions ────────────────────────────────────────────────
    const authFn = new lambda.Function(this, 'AuthFn', {
      functionName: 'milkar-auth',
      handler: 'index.handler',
      code: lambda.Code.fromAsset(path.join(PKG_ROOT, 'backend/functions/auth')),
      ...lambdaDefaults,
      environment: envWithSfn,
    });

    const profileFn = new lambda.Function(this, 'ProfileFn', {
      functionName: 'milkar-profile',
      handler: 'profile.handler',
      code: lambda.Code.fromAsset(path.join(PKG_ROOT, 'backend/functions/auth')),
      ...lambdaDefaults,
      environment: envWithSfn,
    });
    // profileFn needs the pool IDs for account deletion (AdminDeleteUser); it is not
    // part of any UserPool trigger, so these refs create no cycle.
    profileFn.addEnvironment('USER_POOL_ID', userPool.userPoolId);
    profileFn.addEnvironment('USER_POOL_CLIENT_ID', userPoolClient.userPoolClientId);

    const eventsFn = new lambda.Function(this, 'EventsFn', {
      functionName: 'milkar-events',
      handler: 'index.handler',
      code: lambda.Code.fromAsset(path.join(PKG_ROOT, 'backend/functions/events')),
      ...lambdaDefaults,
      environment: envWithSfn,
      timeout: cdk.Duration.seconds(60), // end-event writes every member's thank-you note
    });

    const tasksFn = new lambda.Function(this, 'TasksFn', {
      functionName: 'milkar-tasks',
      handler: 'index.handler',
      code: lambda.Code.fromAsset(path.join(PKG_ROOT, 'backend/functions/tasks')),
      ...lambdaDefaults,
      timeout: cdk.Duration.seconds(60),
      environment: envWithSfn,
    });

    const reviewsFn = new lambda.Function(this, 'ReviewsFn', {
      functionName: 'milkar-reviews',
      handler: 'index.handler',
      code: lambda.Code.fromAsset(path.join(PKG_ROOT, 'backend/functions/reviews')),
      ...lambdaDefaults,
      environment: envWithSfn,
    });

    const translationsFn = new lambda.Function(this, 'TranslationsFn', {
      functionName: 'milkar-translations',
      handler: 'index.handler',
      code: lambda.Code.fromAsset(path.join(PKG_ROOT, 'backend/functions/translations')),
      ...lambdaDefaults,
      environment: envWithSfn,
    });

    const mediaFn = new lambda.Function(this, 'MediaFn', {
      functionName: 'milkar-media',
      handler: 'index.handler',
      code: lambda.Code.fromAsset(path.join(PKG_ROOT, 'backend/functions/media')),
      ...lambdaDefaults,
      environment: envWithSfn,
    });

    const voiceFn = new lambda.Function(this, 'VoiceFn', {
      functionName: 'milkar-voice',
      handler: 'index.handler',
      code: lambda.Code.fromAsset(path.join(PKG_ROOT, 'backend/functions/voice')),
      ...lambdaDefaults,
      timeout: cdk.Duration.seconds(60),
      environment: envWithSfn,
    });

    const notificationsFn = new lambda.Function(this, 'NotificationsFn', {
      functionName: 'milkar-notifications',
      handler: 'index.handler',
      code: lambda.Code.fromAsset(path.join(PKG_ROOT, 'backend/functions/notifications')),
      ...lambdaDefaults,
      environment: envWithSfn,
    });

    const expensesFn = new lambda.Function(this, 'ExpensesFn', {
      functionName: 'milkar-expenses',
      handler: 'index.handler',
      code: lambda.Code.fromAsset(path.join(PKG_ROOT, 'backend/functions/expenses')),
      ...lambdaDefaults,
      environment: envWithSfn,
    });

    const aiFn = new lambda.Function(this, 'AIFn', {
      functionName: 'milkar-ai',
      handler: 'index.handler',
      code: lambda.Code.fromAsset(path.join(PKG_ROOT, 'backend/functions/ai')),
      ...lambdaDefaults,
      timeout: cdk.Duration.seconds(60),
      environment: envWithSfn,
    });

    // STATE_MACHINE_ARN is set as a literal on schedulerFn (see above) to avoid the
    // SchedulerFn ↔ TaskLifecycle circular dependency.

    // Allow Cognito to invoke auth trigger using a region-scoped wildcard to avoid
    // the circular dependency from referencing userPool.userPoolArn (UserPool → AuthFn → UserPool)
    authFn.addPermission('CognitoInvoke', {
      principal: new iam.ServicePrincipal('cognito-idp.amazonaws.com'),
      sourceArn: `arn:aws:cognito-idp:${this.region}:${this.account}:userpool/*`,
    });

    // Wire post-confirmation trigger via the L1 (CfnUserPool) escape hatch to avoid
    // the CDK L2 addTrigger circular dependency
    const cfnUserPool = userPool.node.defaultChild as cognito.CfnUserPool;
    cfnUserPool.lambdaConfig = {
      preSignUp: authFn.functionArn,
      postConfirmation: authFn.functionArn,
    };

    // ─── HTTP API (API Gateway v2) ───────────────────────────────────────
    const httpApi = new apigwv2.HttpApi(this, 'HttpApi', {
      apiName: 'milkar-api',
      corsPreflight: {
        allowHeaders: ['*'],
        allowMethods: [apigwv2.CorsHttpMethod.ANY],
        allowOrigins: ['*'],
      },
    });

    // Use Lazy to build the issuer URL string without creating a CFN dependency from
    // the authorizer back to the UserPool (which would complete the circular dependency chain).
    const cognitoAuthorizer = new apigwv2Auth.HttpJwtAuthorizer(
      'CognitoAuth',
      cdk.Lazy.string({ produce: () => `https://cognito-idp.${this.region}.amazonaws.com/${userPool.userPoolId}` }),
      {
        jwtAudience: [userPoolClient.userPoolClientId],
      }
    );

    const auth = { authorizer: cognitoAuthorizer };

    // Helper: add route with Cognito auth
    const addRoute = (method: apigwv2.HttpMethod, routePath: string, fn: lambda.Function) => {
      httpApi.addRoutes({
        path: routePath,
        methods: [method],
        integration: new apigwv2Integrations.HttpLambdaIntegration(`${fn.node.id}${method}${routePath.replace(/\//g, '_')}`, fn),
        authorizer: cognitoAuthorizer,
      });
    };

    // Profile
    addRoute(apigwv2.HttpMethod.GET,    '/profile',          profileFn);
    addRoute(apigwv2.HttpMethod.PUT,    '/profile',          profileFn);
    addRoute(apigwv2.HttpMethod.DELETE, '/profile',          profileFn);
    addRoute(apigwv2.HttpMethod.GET,    '/events/{eventId}/summary', profileFn);

    // Events
    addRoute(apigwv2.HttpMethod.POST,   '/events',                                         eventsFn);
    addRoute(apigwv2.HttpMethod.GET,    '/events',                                         eventsFn);
    addRoute(apigwv2.HttpMethod.GET,    '/events/{eventId}',                               eventsFn);
    addRoute(apigwv2.HttpMethod.PUT,    '/events/{eventId}',                               eventsFn);
    addRoute(apigwv2.HttpMethod.DELETE, '/events/{eventId}',                               eventsFn);
    addRoute(apigwv2.HttpMethod.POST,   '/events/{eventId}/end',                           eventsFn);
    addRoute(apigwv2.HttpMethod.POST,   '/events/{eventId}/join',                          eventsFn);
    addRoute(apigwv2.HttpMethod.POST,   '/events/{eventId}/invite',                        eventsFn);
    addRoute(apigwv2.HttpMethod.DELETE, '/events/{eventId}/invite',                        eventsFn);
    addRoute(apigwv2.HttpMethod.POST,   '/events/{eventId}/invite/check',                  eventsFn);
    addRoute(apigwv2.HttpMethod.POST,   '/events/{eventId}/invite/accept',                 eventsFn);
    addRoute(apigwv2.HttpMethod.POST,   '/events/{eventId}/invite/decline',                eventsFn);
    addRoute(apigwv2.HttpMethod.GET,    '/events/join/{inviteCode}',                       eventsFn);
    addRoute(apigwv2.HttpMethod.GET,    '/events/{eventId}/members',                       eventsFn);
    addRoute(apigwv2.HttpMethod.POST,   '/events/{eventId}/members/{userId}/approve',      eventsFn);
    addRoute(apigwv2.HttpMethod.DELETE, '/events/{eventId}/members/{userId}',              eventsFn);
    addRoute(apigwv2.HttpMethod.POST,   '/events/{eventId}/members/{userId}/promote',      eventsFn);
    addRoute(apigwv2.HttpMethod.POST,   '/events/{eventId}/members/{userId}/transfer',     eventsFn);
    addRoute(apigwv2.HttpMethod.POST,   '/events/{eventId}/members/{userId}/demote',       eventsFn);

    // Tasks
    addRoute(apigwv2.HttpMethod.POST,   '/events/{eventId}/tasks',    tasksFn);
    addRoute(apigwv2.HttpMethod.GET,    '/events/{eventId}/tasks',    tasksFn);
    addRoute(apigwv2.HttpMethod.GET,    '/tasks/{taskId}',            tasksFn);
    addRoute(apigwv2.HttpMethod.PUT,    '/tasks/{taskId}',            tasksFn);
    addRoute(apigwv2.HttpMethod.DELETE, '/tasks/{taskId}',            tasksFn);
    addRoute(apigwv2.HttpMethod.POST,   '/tasks/{taskId}/claim',      tasksFn);
    addRoute(apigwv2.HttpMethod.POST,   '/tasks/{taskId}/release',    tasksFn);
    addRoute(apigwv2.HttpMethod.POST,   '/tasks/{taskId}/request-help', tasksFn);
    addRoute(apigwv2.HttpMethod.POST,   '/tasks/{taskId}/done',       tasksFn);
    addRoute(apigwv2.HttpMethod.POST,   '/tasks/{taskId}/comments',   tasksFn);
    addRoute(apigwv2.HttpMethod.GET,    '/tasks/{taskId}/comments',   tasksFn);
    addRoute(apigwv2.HttpMethod.PUT,    '/tasks/{taskId}/comments/{commentId}', tasksFn);
    addRoute(apigwv2.HttpMethod.DELETE, '/tasks/{taskId}/comments/{commentId}', tasksFn);

    // Reviews
    addRoute(apigwv2.HttpMethod.POST,   '/tasks/{taskId}/review',     reviewsFn);

    // Translations
    addRoute(apigwv2.HttpMethod.POST,   '/translate',                 translationsFn);
    addRoute(apigwv2.HttpMethod.POST,   '/translate/batch',           translationsFn);

    // Media
    addRoute(apigwv2.HttpMethod.POST,   '/media/presign',             mediaFn);
    // Presigned READ for private attachments — without this route every
    // MediaPreview 404s and shows "Could not load".
    addRoute(apigwv2.HttpMethod.GET,    '/media/presign',             mediaFn);
    addRoute(apigwv2.HttpMethod.POST,   '/media/process',             mediaFn);
    addRoute(apigwv2.HttpMethod.POST,   '/media/check',               mediaFn);
    addRoute(apigwv2.HttpMethod.POST,   '/media/clear',               mediaFn);

    // Voice
    addRoute(apigwv2.HttpMethod.POST,   '/voice/transcribe',          voiceFn);
    addRoute(apigwv2.HttpMethod.GET,    '/voice/transcribe/{jobName}', voiceFn);
    addRoute(apigwv2.HttpMethod.POST,   '/voice/synthesize',          voiceFn);

    // Notifications & announcements
    addRoute(apigwv2.HttpMethod.GET,    '/notifications',             notificationsFn);
    addRoute(apigwv2.HttpMethod.POST,   '/notifications/{updateId}/read', notificationsFn);
    addRoute(apigwv2.HttpMethod.POST,   '/notifications/read',        notificationsFn);
    addRoute(apigwv2.HttpMethod.PUT,    '/notifications/preferences', notificationsFn);
    addRoute(apigwv2.HttpMethod.POST,   '/events/{eventId}/announcements',              notificationsFn);
    addRoute(apigwv2.HttpMethod.GET,    '/events/{eventId}/announcements',              notificationsFn);
    addRoute(apigwv2.HttpMethod.POST,   '/events/{eventId}/announcements/{updateId}/pin', notificationsFn);
    addRoute(apigwv2.HttpMethod.PUT,    '/events/{eventId}/announcements/{updateId}', notificationsFn);
    addRoute(apigwv2.HttpMethod.DELETE, '/events/{eventId}/announcements/{updateId}',  notificationsFn);

    // Expenses
    addRoute(apigwv2.HttpMethod.POST,   '/tasks/{taskId}/expenses',    expensesFn);
    addRoute(apigwv2.HttpMethod.GET,    '/tasks/{taskId}/expenses',    expensesFn);
    addRoute(apigwv2.HttpMethod.POST,   '/expenses/{expenseId}/approve', expensesFn);
    addRoute(apigwv2.HttpMethod.POST,   '/expenses/{expenseId}/log',   expensesFn);
    addRoute(apigwv2.HttpMethod.POST,   '/expenses/{expenseId}/settle', expensesFn);
    addRoute(apigwv2.HttpMethod.POST,   '/expenses/{expenseId}/advance', expensesFn);
    addRoute(apigwv2.HttpMethod.GET,    '/events/{eventId}/expenses',  expensesFn);

    // AI
    addRoute(apigwv2.HttpMethod.POST,   '/ai/suggest-task',           aiFn);
    addRoute(apigwv2.HttpMethod.POST,   '/ai/summarize',              aiFn);
    addRoute(apigwv2.HttpMethod.POST,   '/ai/chat',                   aiFn);

    // ─── CloudFormation Outputs ─────────────────────────────────────────
    new cdk.CfnOutput(this, 'ApiUrl', {
      value: httpApi.apiEndpoint,
      description: 'API Gateway endpoint — paste as VITE_API_URL in Amplify',
      exportName: 'MilkarApiUrl',
    });

    new cdk.CfnOutput(this, 'UserPoolId', {
      value: userPool.userPoolId,
      description: 'Cognito User Pool ID — paste as VITE_USER_POOL_ID in Amplify',
      exportName: 'MilkarUserPoolId',
    });

    new cdk.CfnOutput(this, 'UserPoolClientId', {
      value: userPoolClient.userPoolClientId,
      description: 'Cognito User Pool Client ID — paste as VITE_USER_POOL_CLIENT_ID in Amplify',
      exportName: 'MilkarUserPoolClientId',
    });

    new cdk.CfnOutput(this, 'MediaBucketName', {
      value: mediaBucket.bucketName,
      description: 'S3 media bucket name',
      exportName: 'MilkarMediaBucket',
    });

    new cdk.CfnOutput(this, 'StateMachineArn', {
      value: stateMachine.stateMachineArn,
      description: 'Step Functions state machine ARN',
    });
  }
}
