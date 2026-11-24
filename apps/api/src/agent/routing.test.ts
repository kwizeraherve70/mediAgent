import { describe, expect, it } from 'vitest';

import { matchDepartments } from './routing';

const departments = [
  {
    id: 'd1',
    name: 'Pediatrics',
    description: null,
    serviceKeywords: ['child', 'baby', 'umwana', 'enfant'],
  },
  {
    id: 'd2',
    name: 'Cardiology',
    description: null,
    serviceKeywords: ['heart', 'blood pressure', 'umutima', 'cœur'],
  },
  {
    id: 'd3',
    name: 'Dentistry',
    description: null,
    serviceKeywords: ['tooth', 'dentist', 'amenyo', 'dent'],
  },
];

describe('matchDepartments', () => {
  it.each([
    ['Umwana wanjye akeneye muganga ejo', ['Pediatrics']],
    ['My blood pressure is high', ['Cardiology']],
    ['Mon cœur bat vite', ['Cardiology']],
    ["Kwa muganga w'amenyo", ['Dentistry']],
    ['I need cardiology and a dentist', ['Cardiology', 'Dentistry']],
  ])('%j → %j', (text, names) => {
    expect(matchDepartments(text, departments).map((m) => m.name)).toEqual(names);
  });

  it('matches whole words only, and nothing when no keyword fits', () => {
    expect(matchDepartments('I want to identify my appointment', departments)).toEqual([]); // "dent" inside a word
    expect(matchDepartments('When do you open?', departments)).toEqual([]);
  });
});
