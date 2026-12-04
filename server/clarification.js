const QUESTION_LIMIT = 6;

// This catches textual repeats, including changes in case, spacing, and list numbering.
// It cannot determine whether differently worded questions ask for the same information.
export function normalizeQuestion(question) {
  return question.normalize('NFKC').replace(/^\s*\d+[.)]\s*/, '').trim()
    .toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
}

export function analyzeConversation(messages, strategy) {
  const asked = new Set();
  const refused = new Set();
  let questionCount = 0;
  let batchRounds = 0;
  let previouslyFinished = false;

  for (const message of messages) {
    if (message.role === 'user') {
      if (message.action === 'refuse' && !message.refusedQuestion) throw new Error('Select a question to refuse.');
      if (message.refusedQuestion) {
        const key = normalizeQuestion(message.refusedQuestion);
        if (!key || !asked.has(key)) throw new Error('The refused question was not asked.');
        refused.add(key);
      }
      continue;
    }
    const questions = message.questions || [];
    if (strategy === 'sequential' && questions.length > 1) throw new Error('Sequential clarification allows one question per turn.');
    if (strategy === 'batch' && questions.length && ++batchRounds > 1) throw new Error('Batch clarification allows one question round.');
    if (previouslyFinished && questions.length) throw new Error('Clarification cannot restart after a final response.');
    if (message.finished && questions.length) throw new Error('A final response cannot contain questions.');
    for (const question of questions) {
      const key = normalizeQuestion(question);
      if (!key || asked.has(key)) throw new Error('Repeated clarification question in conversation.');
      asked.add(key);
      questionCount++;
    }
    if (questionCount > QUESTION_LIMIT) throw new Error('Clarification exceeds six questions.');
    previouslyFinished ||= message.finished === true;
  }

  const last = messages.at(-1);
  const batchRefusalPending = strategy === 'batch' && (last.action === 'refuse' || last.refusedQuestion) &&
    !previouslyFinished && asked.size > refused.size;
  const mustFinish = previouslyFinished || (questionCount === QUESTION_LIMIT && !batchRefusalPending) ||
    last.action === 'proceed' || (strategy === 'batch' &&
      (last.action === 'skip' || (questionCount > 0 && !batchRefusalPending)));
  return {
    strategy,
    asked,
    questionCount,
    remaining: QUESTION_LIMIT - questionCount,
    maxQuestions: mustFinish || batchRefusalPending ? 0 : strategy === 'batch' ? QUESTION_LIMIT : 1,
    mustFinish,
    mustClarify: strategy === 'sequential' && !mustFinish,
    batchRefusalPending,
  };
}

export function validateAgentReply(reply, policy) {
  if (typeof reply.text !== 'string' || typeof reply.finished !== 'boolean' ||
      !Array.isArray(reply.questions) || reply.questions.length > policy.maxQuestions ||
      !reply.questions.every(q => typeof q === 'string' && q.length <= 2000 && q.trim()) ||
      (reply.finished && reply.questions.length) ||
      (!reply.text.trim() && !reply.questions.length) ||
      (policy.mustFinish && !reply.finished) ||
      (policy.mustClarify && (reply.finished || reply.questions.length !== 1)) ||
      (!reply.finished && !reply.questions.length)) throw new Error('Invalid model output');
  if (policy.strategy === 'sequential') {
    if (/[?？]/u.test(reply.text)) throw new Error('Questions must only appear in the question field.');
    if (reply.questions.some(question => (question.match(/[?？]/gu) || []).length > 1)) throw new Error('Only one question is allowed per turn.');
  }
  const newQuestions = new Set();
  for (const question of reply.questions) {
    const key = normalizeQuestion(question);
    if (!key || policy.asked.has(key) || newQuestions.has(key)) throw new Error('Repeated clarification question');
    newQuestions.add(key);
  }
}
