import type { ApiClient } from "../../../contracts/core";
import type { LearningApiV1 } from "./learning-service.mjs";

export function createLearningApiV1(client: ApiClient): LearningApiV1;
