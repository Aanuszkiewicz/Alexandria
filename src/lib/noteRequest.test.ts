import { describe, expect, it } from 'vitest';
import { noteBody, noteTitle, parseNoteRequest, uniqueTitle } from './noteRequest';

describe('parseNoteRequest', () => {
  it.each([
    ['Create a note on rome travel advice', 'Rome travel advice'],
    ['can you please write me a short note about the Punic Wars?', 'The Punic Wars'],
    ['Make notes on photosynthesis, please', 'Photosynthesis'],
    ['Please draft a new note called "Packing list".', 'Packing list'],
    ['Create a quick, simple note on tides', 'Tides'],
    ['write up a detailed study note covering gladiators for me', 'Gladiators'],
  ])('%s', (query, title) => expect(parseNoteRequest(query)?.title).toBe(title));

  it.each([
    'What is a good note on Rome?',
    'How do I write a note about Rome?',
    'Write a thank-you note to my boss',
    'Write about notes on a piano',
    'Summarize my note on Rome',
    'Tell me about Rome',
    'Create a note',
    'Write a summary of my notes on Rome',
    'Write a program that prints notes on a screen',
    'Create a table of the notes about Rome',
    "Don't create a note on Rome",
  ])('leaves "%s" alone', (query) => expect(parseNoteRequest(query)).toBeNull());

  it.each(['this', 'all of this', 'the above', 'our conversation so far', 'what we discussed', 'this document'])('has no title for "%s"', (topic) => {
    expect(parseNoteRequest(`Create a note on ${topic}`)).toMatchObject({ topic, title: '' });
  });

  it('knows a topic that needs the question before it', () => {
    expect(parseNoteRequest('Create a note on its causes')).toMatchObject({ title: 'Its causes', followsUp: true });
    expect(parseNoteRequest('Create a note on Rome')?.followsUp).toBe(false);
  });
});

it('titles and bodies', () => {
  expect(noteTitle('what about [[Rome]]?')).toBe('What about Rome');
  expect(uniqueTitle('Rome', ['rome', 'Rome 2'])).toBe('Rome 3');
  expect(uniqueTitle('Rome', ['Romeo'])).toBe('Rome');
  expect(noteBody('Rome', '# Travel in Rome\n\nGo early [1].\n\n## Food')).toBe('# Rome\n\nGo early [1].\n\n## Food\n');
  expect(noteBody('Rome', '## Food\n\n- Pasta')).toBe('# Rome\n\n## Food\n\n- Pasta\n');
});
