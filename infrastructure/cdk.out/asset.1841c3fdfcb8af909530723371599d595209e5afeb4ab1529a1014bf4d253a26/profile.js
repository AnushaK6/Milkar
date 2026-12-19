const { db, ok, err, getUserId } = require('/opt/nodejs/utils');
const { CognitoIdentityProviderClient, AdminDeleteUserCommand } = require('@aws-sdk/client-cognito-identity-provider');

const cognito = new CognitoIdentityProviderClient({ region: process.env.REGION });

exports.handler = async (event) => {
  const userId = getUserId(event);
  if (!userId) return err('Unauthorized', 401);

  const method = event.requestContext.http.method;
  const path = event.requestContext.http.path;

  // GET /profile
  if (method === 'GET' && path === '/profile') {
    const user = await db.get(process.env.USERS_TABLE, { userId });
    if (!user.Item) return err('User not found', 404);
    return ok(user.Item);
  }

  // PUT /profile
  if (method === 'PUT' && path === '/profile') {
    const body = JSON.parse(event.body || '{}');
    const { name, phone, preferredLanguage, phoneVisibility } = body;

    const updates = {};
    if (name) updates.name = name;
    if (phone !== undefined) updates.phone = phone;
    if (preferredLanguage) updates.preferredLanguage = preferredLanguage;
    if (phoneVisibility) updates.phoneVisibility = phoneVisibility;
    updates.updatedAt = new Date().toISOString();

    const setExpressions = Object.keys(updates).map((k) => `#${k} = :${k}`);
    const result = await db.update(
      process.env.USERS_TABLE,
      { userId },
      `SET ${setExpressions.join(', ')}`,
      Object.fromEntries(Object.entries(updates).map(([k, v]) => [`:${k}`, v])),
      Object.fromEntries(Object.keys(updates).map((k) => [`#${k}`, k]))
    );
    return ok(result.Attributes);
  }

  // DELETE /profile — delete account
  if (method === 'DELETE' && path === '/profile') {
    const user = await db.get(process.env.USERS_TABLE, { userId });
    if (!user.Item) return err('User not found', 404);

    // Delete from Cognito
    await cognito.send(new AdminDeleteUserCommand({
      UserPoolId: process.env.USER_POOL_ID,
      Username: user.Item.email,
    }));

    // Delete from DynamoDB
    await db.delete(process.env.USERS_TABLE, { userId });

    return ok({ message: 'Account deleted' });
  }

  // GET /events/{eventId}/summary
  const summaryMatch = path.match(/^\/events\/([^/]+)\/summary$/);
  if (method === 'GET' && summaryMatch) {
    const eventId = summaryMatch[1];
    const member = await db.get(process.env.MEMBERS_TABLE, { eventId, userId });
    if (!member.Item) return err('Not a member', 403);

    const tasks = await db.query({
      TableName: process.env.TASKS_TABLE,
      IndexName: 'eventId-index',
      KeyConditionExpression: 'eventId = :eid',
      ExpressionAttributeValues: { ':eid': eventId },
    });

    const myPosted = (tasks.Items || []).filter((t) => t.createdBy === userId);
    const myClaimed = (tasks.Items || []).filter((t) => t.claimedBy?.includes(userId));
    const myDone = myClaimed.filter((t) => t.status === 'done' || t.status === 'approved');
    const kudosReceived = myDone.reduce((sum, t) => sum + (t.kudosFor?.[userId] || 0), 0);

    const { BedrockRuntimeClient, InvokeModelCommand } = require('@aws-sdk/client-bedrock-runtime');
    const bedrock = new BedrockRuntimeClient({ region: process.env.REGION });

    const user = await db.get(process.env.USERS_TABLE, { userId });
    const userName = user.Item?.name || 'Volunteer';

    const prompt = `Write a warm, personal thank-you note (3-4 sentences) for a volunteer named ${userName} who completed ${myDone.length} tasks, posted ${myPosted.length} tasks, and received ${kudosReceived} kudos at a community event. Be specific and appreciative.`;

    let thankYouNote = `Thank you, ${userName}! You completed ${myDone.length} tasks and received ${kudosReceived} kudos. Your contribution made this event possible.`;

    try {
      const bedrockRes = await bedrock.send(new InvokeModelCommand({
        modelId: 'amazon.nova-lite-v1:0',
        contentType: 'application/json',
        accept: 'application/json',
        body: JSON.stringify({
          messages: [{ role: 'user', content: [{ text: prompt }] }],
          inferenceConfig: { maxTokens: 200 },
        }),
      }));
      const parsed = JSON.parse(new TextDecoder().decode(bedrockRes.body));
      thankYouNote = parsed.output?.message?.content?.[0]?.text || thankYouNote;
    } catch (e) {
      console.error('Bedrock error:', e.message);
    }

    return ok({
      userId,
      userName,
      tasksCompleted: myDone.length,
      tasksPosted: myPosted.length,
      kudosReceived,
      thankYouNote,
    });
  }

  return err('Not found', 404);
};
