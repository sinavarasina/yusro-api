import { badRequest } from './errors.js';

export const LESSON_CODE_PATTERN = /^l\d{3}m\d{3}$/;
export const EXERCISE_CODE_PATTERN = /^[cl]\d{3}$/;

export function requireLessonCode(code: string): void {
  if (!LESSON_CODE_PATTERN.test(code)) {
    throw badRequest('Lesson code must match lNNNmNNN.');
  }
}

export function requireExerciseCode(code: string): void {
  if (!EXERCISE_CODE_PATTERN.test(code)) {
    throw badRequest('Exercise code must match cNNN or lNNN.');
  }
}
