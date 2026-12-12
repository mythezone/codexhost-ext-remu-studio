export interface TabActivitySnapshot {
  epoch: string;
  revision: number;
  sessions: { threadId: string; state: string; harnessId?: string }[];
  completions: { threadId: string; revision: number; key: string }[];
}

const READ_KEY = "remu-studio:tab-activity-read:v1";

export class TabActivity {
  private epoch = "";
  private revision = -1;
  private sessions = new Map<string, TabActivitySnapshot["sessions"][number]>();
  private completions = new Map<string, TabActivitySnapshot["completions"][number]>();
  private seen = new Map<string, string>();

  constructor(private readonly storage?: Storage) {}

  update(snapshot: TabActivitySnapshot): boolean {
    if (this.epoch === snapshot.epoch && this.revision === snapshot.revision) return false;
    if (this.epoch !== snapshot.epoch || snapshot.revision < this.revision) this.completions.clear();
    if (this.epoch !== snapshot.epoch) {
      this.epoch = snapshot.epoch;
      this.seen.clear();
      try {
        const saved = JSON.parse((this.storage ?? window.localStorage).getItem(READ_KEY) ?? "null");
        if (saved?.epoch === this.epoch && Array.isArray(saved.seen)) {
          this.seen = new Map(saved.seen);
        }
      } catch {
        // The current window can still track reads if storage is unavailable.
      }
    }
    this.revision = snapshot.revision;
    this.sessions = new Map(snapshot.sessions.map((session) => [session.threadId, session]));
    for (const completion of snapshot.completions) {
      const { threadId, revision } = completion;
      if (revision > (this.completions.get(threadId)?.revision ?? -1)) {
        this.completions.delete(threadId);
        this.completions.set(threadId, completion);
      }
    }
    while (this.completions.size > 256) this.completions.delete(this.completions.keys().next().value!);
    return true;
  }

  status(id: string): string | undefined {
    return this.sessions.get(id)?.state;
  }

  harnessId(id: string): string | undefined {
    return this.sessions.get(id)?.harnessId;
  }

  isUnread(id: string): boolean {
    const completion = this.completions.get(id);
    return completion !== undefined && completion.key !== this.seen.get(id);
  }

  markRead(id: string): void {
    if (!this.isUnread(id)) return;
    this.seen.delete(id);
    this.seen.set(id, this.completions.get(id)!.key);
    while (this.seen.size > 256) this.seen.delete(this.seen.keys().next().value!);
    try {
      (this.storage ?? window.localStorage).setItem(READ_KEY, JSON.stringify({ epoch: this.epoch, seen: [...this.seen] }));
    } catch {
      // Keep the read marker for this window.
    }
  }
}
