/** Applies one semver bump per commit subject, oldest first: breaking or `feat` is minor before 1.0.0, anything else patch. */
export const bumpVersion = (base: string, subjects: string[]) => {
  let [major = 0, minor = 0, patch = 0] = base.split('.').map(Number);
  for (const subject of subjects) {
    const [, type, breaking] = /^(\w+)(?:\([^)]*\))?(!)?:/.exec(subject) ?? [];
    if (breaking && major > 0) [major, minor, patch] = [major + 1, 0, 0];
    else if (breaking || type === 'feat') [minor, patch] = [minor + 1, 0];
    else patch += 1;
  }
  return `${major}.${minor}.${patch}`;
};
