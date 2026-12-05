export interface Rule {
  all: string[];
  any: string[];
  coreq: string[];
  minCredits: number;
  minProgramCourses?: number;
  programCourseCodes?: string[];
  previousId?: string;
  previousSeason?: string;
}
export interface Course {
  id: string;
  code: string;
  title: string;
  rule: Rule;
  credits: number;
  loadCredits: number;
}
export interface Term {
  id: string;
  season: string;
  year: number;
  courses: string[];
}
export interface Profile {
  program: string;
  track: string;
  priorCodes: string[];
  choices: Record<string, string>;
  startYear: number;
}
export interface Workspace {
  phase: string;
  plan?: { profile: Profile; terms: Term[]; courses: Course[] } | null;
}
