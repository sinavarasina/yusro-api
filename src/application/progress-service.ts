import { requireLessonCode } from '../domain/identifiers.js';
import type { Actor, LessonProgressStatus } from '../domain/models.js';
import type { Clock, ProgressRepository } from '../domain/ports.js';

export class ProgressService {
  constructor(
    private readonly progress: ProgressRepository,
    private readonly clock: Clock,
  ) {}

  list(actor: Actor) {
    return this.progress.listForUser(actor.userId);
  }

  upsert(actor: Actor, lessonCode: string, status: LessonProgressStatus) {
    requireLessonCode(lessonCode);
    return this.progress.upsert({
      userId: actor.userId,
      lessonCode,
      status,
      now: this.clock.now(),
    });
  }
}
