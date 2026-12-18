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
import * as logs from 'aws-cdk-lib/aws-logs';
import * as path from 'path';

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

    const userPoolClient = new cognito.UserPoolClient(this, 'UserPoolClient', {
      userPool,
      userPoolClientName: 'milkar-web',
      generateSecret: false,
      authFlows: {
        userPassword: true,
        userSrp: true,
      },
      preventUserExistenceErrors: true,
    });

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
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    const membersTable = new dynamodb.Table(this, 'MembersTable', {
      tableName: 'milkar-members',
      partitionKey: { name: 'eventId', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'userId', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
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

    // ─── SNS Topic ──────────────────────────────────────────────────────
    const notificationsTopic = new sns.Topic(this, 'NotificationsTopic', {
      topicName: 'milkar-notifications',
    });

    // ─── Lambda Shared Layer ────────────────────────────────────────────
    const sharedLayer = new lambda.LayerVersion(this, 'SharedLayer', {
      layerVersionName: 'milkar-shared',
      code: lambda.Code.fromAsset(
        path.join(__dirname, '../../backend/layers/shared'),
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
      actions: ['s3:GetObject', 's3:PutObject', 's3:DeleteObject'],
      resources: [`${mediaBucket.bucketArn}/*`],
    }));
    lambdaRole.addToPolicy(new iam.PolicyStatement({
      actions: [
        'translate:TranslateText',
        'transcribe:StartTranscriptionJob', 'transcribe:GetTranscriptionJob',
        'polly:SynthesizeSpeech',
        'rekognition:DetectFaces',
        'bedrock:InvokeModel', 'bedrock:InvokeModelWithResponseStream',
      ],
      resources: ['*'],
    }));
    lambdaRole.addToPolicy(new iam.PolicyStatement({
      actions: ['sns:Publish', 'ses:SendEmail', 'ses:SendRawEmail'],
      resources: ['*'],
    }));
    lambdaRole.addToPolicy(new iam.PolicyStatement({
      actions: ['states:StartExecution', 'states:StopExecution'],
      resources: ['*'],
    }));
    lambdaRole.addToPolicy(new iam.PolicyStatement({
      actions: ['cognito-idp:AdminGetUser', 'cognito-idp:AdminUpdateUserAttributes', 'cognito-idp:AdminDeleteUser'],
      resources: [userPool.userPoolArn],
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
      USER_POOL_ID: userPool.userPoolId,
      USER_POOL_CLIENT_ID: userPoolClient.userPoolClientId,
      REGION: this.region,
      NOTIFICATIONS_TOPIC_ARN: notificationsTopic.topicArn,
      SES_FROM_EMAIL: this.node.tryGetContext('sesFromEmail') || 'noreply@example.com',
    };

    const lambdaDefaults = {
      runtime: lambda.Runtime.NODEJS_20_X,
      layers: [sharedLayer],
      role: lambdaRole,
      environment: commonEnv,
      timeout: cdk.Duration.seconds(30),
      memorySize: 256,
      logRetention: logs.RetentionDays.ONE_WEEK,
    };

    // ─── Step Functions state machine ───────────────────────────────────
    // Defined before Lambdas so ARN can be passed in as env var

    // Placeholder Lambda for the scheduler (defined later, referenced in SFN)
    const schedulerFn = new lambda.Function(this, 'SchedulerFn', {
      functionName: 'milkar-scheduler',
      handler: 'index.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend/functions/scheduler')),
      ...lambdaDefaults,
      timeout: cdk.Duration.seconds(60),
    });

    const checkTask = new sfnTasks.LambdaInvoke(this, 'CheckTaskStatus', {
      lambdaFunction: schedulerFn,
      payload: sfn.TaskInput.fromObject({
        action: 'CHECK_STATUS',
        'taskId.$': '$.taskId',
        'eventId.$': '$.eventId',
      }),
      resultPath: '$.checkResult',
    });

    const sendReminder = new sfnTasks.LambdaInvoke(this, 'SendReminder', {
      lambdaFunction: schedulerFn,
      payload: sfn.TaskInput.fromObject({
        action: 'SEND_REMINDER',
        'taskId.$': '$.taskId',
        'eventId.$': '$.eventId',
      }),
      resultPath: sfn.JsonPath.DISCARD,
    });

    const escalate = new sfnTasks.LambdaInvoke(this, 'Escalate', {
      lambdaFunction: schedulerFn,
      payload: sfn.TaskInput.fromObject({
        action: 'ESCALATE',
        'taskId.$': '$.taskId',
        'eventId.$': '$.eventId',
      }),
      resultPath: sfn.JsonPath.DISCARD,
    });

    const done = new sfn.Succeed(this, 'TaskComplete');

    const waitForClaim = new sfn.Wait(this, 'WaitForClaim', {
      time: sfn.WaitTime.secondsPath('$.waitSeconds'),
    });

    const waitAfterReminder = new sfn.Wait(this, 'WaitAfterReminder', {
      time: sfn.WaitTime.duration(cdk.Duration.hours(1)),
    });

    const route = new sfn.Choice(this, 'RouteByStatus')
      .when(sfn.Condition.stringEquals('$.checkResult.Payload.status', 'SEND_REMINDER'),
        sendReminder.next(waitAfterReminder).next(checkTask))
      .when(sfn.Condition.stringEquals('$.checkResult.Payload.status', 'ESCALATE'),
        escalate.next(done))
      .when(sfn.Condition.stringEquals('$.checkResult.Payload.status', 'DONE'), done)
      .otherwise(waitForClaim.next(checkTask));

    const definition = waitForClaim.next(checkTask).next(route);

    const stateMachine = new sfn.StateMachine(this, 'TaskLifecycle', {
      stateMachineName: 'milkar-task-lifecycle',
      definitionBody: sfn.DefinitionBody.fromChainable(definition),
      timeout: cdk.Duration.days(7),
    });

    // Add STATE_MACHINE_ARN to all Lambda env after it's created
    const envWithSfn = {
      ...commonEnv,
      STATE_MACHINE_ARN: stateMachine.stateMachineArn,
    };

    // ─── Lambda functions ────────────────────────────────────────────────
    const authFn = new lambda.Function(this, 'AuthFn', {
      functionName: 'milkar-auth',
      handler: 'index.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend/functions/auth')),
      ...lambdaDefaults,
      environment: envWithSfn,
    });

    const profileFn = new lambda.Function(this, 'ProfileFn', {
      functionName: 'milkar-profile',
      handler: 'profile.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend/functions/auth')),
      ...lambdaDefaults,
      environment: envWithSfn,
    });

    const eventsFn = new lambda.Function(this, 'EventsFn', {
      functionName: 'milkar-events',
      handler: 'index.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend/functions/events')),
      ...lambdaDefaults,
      environment: envWithSfn,
    });

    const tasksFn = new lambda.Function(this, 'TasksFn', {
      functionName: 'milkar-tasks',
      handler: 'index.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend/functions/tasks')),
      ...lambdaDefaults,
      timeout: cdk.Duration.seconds(60),
      environment: envWithSfn,
    });

    const reviewsFn = new lambda.Function(this, 'ReviewsFn', {
      functionName: 'milkar-reviews',
      handler: 'index.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend/functions/reviews')),
      ...lambdaDefaults,
      environment: envWithSfn,
    });

    const translationsFn = new lambda.Function(this, 'TranslationsFn', {
      functionName: 'milkar-translations',
      handler: 'index.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend/functions/translations')),
      ...lambdaDefaults,
      environment: envWithSfn,
    });

    const mediaFn = new lambda.Function(this, 'MediaFn', {
      functionName: 'milkar-media',
      handler: 'index.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend/functions/media')),
      ...lambdaDefaults,
      environment: envWithSfn,
    });

    const voiceFn = new lambda.Function(this, 'VoiceFn', {
      functionName: 'milkar-voice',
      handler: 'index.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend/functions/voice')),
      ...lambdaDefaults,
      timeout: cdk.Duration.seconds(60),
      environment: envWithSfn,
    });

    const notificationsFn = new lambda.Function(this, 'NotificationsFn', {
      functionName: 'milkar-notifications',
      handler: 'index.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend/functions/notifications')),
      ...lambdaDefaults,
      environment: envWithSfn,
    });

    const expensesFn = new lambda.Function(this, 'ExpensesFn', {
      functionName: 'milkar-expenses',
      handler: 'index.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend/functions/expenses')),
      ...lambdaDefaults,
      environment: envWithSfn,
    });

    const aiFn = new lambda.Function(this, 'AIFn', {
      functionName: 'milkar-ai',
      handler: 'index.handler',
      code: lambda.Code.fromAsset(path.join(__dirname, '../../backend/functions/ai')),
      ...lambdaDefaults,
      timeout: cdk.Duration.seconds(60),
      environment: envWithSfn,
    });

    // Wire scheduler's STATE_MACHINE_ARN now that the state machine exists
    schedulerFn.addEnvironment('STATE_MACHINE_ARN', stateMachine.stateMachineArn);

    // Allow state machine to invoke scheduler
    stateMachine.grantStartExecution(lambdaRole);

    // Allow Cognito to invoke auth trigger
    authFn.addPermission('CognitoInvoke', {
      principal: new iam.ServicePrincipal('cognito-idp.amazonaws.com'),
      sourceArn: userPool.userPoolArn,
    });

    // Wire post-confirmation trigger
    userPool.addTrigger(cognito.UserPoolOperation.POST_CONFIRMATION, authFn);

    // ─── HTTP API (API Gateway v2) ───────────────────────────────────────
    const httpApi = new apigwv2.HttpApi(this, 'HttpApi', {
      apiName: 'milkar-api',
      corsPreflight: {
        allowHeaders: ['*'],
        allowMethods: [apigwv2.CorsHttpMethod.ANY],
        allowOrigins: ['*'],
      },
    });

    const cognitoAuthorizer = new apigwv2Auth.HttpJwtAuthorizer(
      'CognitoAuth',
      `https://cognito-idp.${this.region}.amazonaws.com/${userPool.userPoolId}`,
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
    addRoute(apigwv2.HttpMethod.GET,    '/events/join/{inviteCode}',                       eventsFn);
    addRoute(apigwv2.HttpMethod.GET,    '/events/{eventId}/members',                       eventsFn);
    addRoute(apigwv2.HttpMethod.POST,   '/events/{eventId}/members/{userId}/approve',      eventsFn);
    addRoute(apigwv2.HttpMethod.DELETE, '/events/{eventId}/members/{userId}',              eventsFn);
    addRoute(apigwv2.HttpMethod.POST,   '/events/{eventId}/members/{userId}/promote',      eventsFn);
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

    // Reviews
    addRoute(apigwv2.HttpMethod.POST,   '/tasks/{taskId}/review',     reviewsFn);

    // Translations
    addRoute(apigwv2.HttpMethod.POST,   '/translate',                 translationsFn);

    // Media
    addRoute(apigwv2.HttpMethod.POST,   '/media/presign',             mediaFn);
    addRoute(apigwv2.HttpMethod.POST,   '/media/process',             mediaFn);

    // Voice
    addRoute(apigwv2.HttpMethod.POST,   '/voice/transcribe',          voiceFn);
    addRoute(apigwv2.HttpMethod.GET,    '/voice/transcribe/{jobName}', voiceFn);
    addRoute(apigwv2.HttpMethod.POST,   '/voice/synthesize',          voiceFn);

    // Notifications & announcements
    addRoute(apigwv2.HttpMethod.GET,    '/notifications',             notificationsFn);
    addRoute(apigwv2.HttpMethod.POST,   '/notifications/{updateId}/read', notificationsFn);
    addRoute(apigwv2.HttpMethod.PUT,    '/notifications/preferences', notificationsFn);
    addRoute(apigwv2.HttpMethod.POST,   '/events/{eventId}/announcements',              notificationsFn);
    addRoute(apigwv2.HttpMethod.GET,    '/events/{eventId}/announcements',              notificationsFn);
    addRoute(apigwv2.HttpMethod.POST,   '/events/{eventId}/announcements/{updateId}/pin', notificationsFn);
    addRoute(apigwv2.HttpMethod.DELETE, '/events/{eventId}/announcements/{updateId}',  notificationsFn);

    // Expenses
    addRoute(apigwv2.HttpMethod.POST,   '/tasks/{taskId}/expenses',    expensesFn);
    addRoute(apigwv2.HttpMethod.GET,    '/tasks/{taskId}/expenses',    expensesFn);
    addRoute(apigwv2.HttpMethod.POST,   '/expenses/{expenseId}/approve', expensesFn);
    addRoute(apigwv2.HttpMethod.POST,   '/expenses/{expenseId}/log',   expensesFn);
    addRoute(apigwv2.HttpMethod.POST,   '/expenses/{expenseId}/settle', expensesFn);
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
