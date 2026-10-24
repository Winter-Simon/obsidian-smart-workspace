import { DecisionItem } from "../data/decisions";
import { ProjectItem } from "../data/projects";
import { TodayTodo, WeekDiaryDay } from "../data/diary";

export interface HomepageData {
  projects: ProjectItem[];
  decisions: DecisionItem[];
  todos: TodayTodo[];
  week: WeekDiaryDay[];
}
