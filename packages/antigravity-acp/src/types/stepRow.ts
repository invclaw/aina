import type {
  ErrorDetails,
  PermissionInfo,
  TaskDetails,
} from "../conversation/columns";
import type { StepPayload } from "../gen/steps";

export type StepRow = {
  idx: number;
  stepType: number;
  status: number;
  stepPayload: StepPayload;
  toolOutput?: string | null;
  error?: ErrorDetails | null;
  permission?: PermissionInfo | null;
  task?: TaskDetails | null;
};
