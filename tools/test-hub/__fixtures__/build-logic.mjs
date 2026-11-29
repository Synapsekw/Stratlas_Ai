// A stand-in for logic.mjs: it imports from the contract only and exports in the three ways the
// build inlines. The closing tag in the text below must not end the script it is inlined into.
import { PHASES, RESULTS } from './schema.mjs';
import {
  allSteps,
  // a second import, over several lines
  phaseIndex,
} from './schema.mjs';

export const CLOSING_TAG = '</script>';

export function countSteps(section) {
  return allSteps(section).length;
}

export class Tally {
  constructor() {
    this.count = Object.fromEntries(RESULTS.map((result) => [result, 0]));
  }

  add(result) {
    this.count[result] += 1;
    return this;
  }
}

export const summaryLine = (model) =>
  `${model.sections.length} sections, ${PHASES.length} phases, built from ${model.facts.commit}, own data is phase ${phaseIndex('own-data') + 1}`;
