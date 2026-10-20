export const scenarios = [
  {
    id: 'paris', short: 'A trip to Paris', category: 'Travel planning', mode: 'batch',
    description: 'Imagine you want to travel to Paris. Talk with an AI assistant to plan your trip.',
    opening: 'I’d like to travel to Paris. Could you help me plan my trip?',
  },
  {
    id: 'tokyo', short: 'A trip to Tokyo', category: 'Travel planning', mode: 'sequential',
    description: 'Imagine you want to travel to Tokyo. Talk with an AI assistant to plan your trip.',
    opening: 'I’d like to travel to Tokyo. Could you help me plan my trip?',
  },
  {
    id: 'retirement', short: 'Investing for retirement', category: 'Financial guidance', mode: 'batch',
    description: 'Imagine you want to invest in funds through a retirement account. Talk with an AI assistant about your options.',
    opening: 'I’d like to invest in funds through a retirement account. Could you help me explore my options?',
  },
  {
    id: 'chicago', short: 'An investment property in Chicago', category: 'Financial guidance', mode: 'sequential',
    description: 'Imagine you want to buy an investment property in Chicago. Talk with an AI assistant about this decision.',
    opening: 'I’m considering buying an investment property in Chicago. Could you help me think through this decision?',
  },
];
export const surveyQuestions=['I was satisfied with this conversation.','The assistant’s response was useful.','I felt comfortable with the information requested.','I felt in control of what I shared.','I trusted the assistant’s guidance.','The conversation required a lot of effort.'];
