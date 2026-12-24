-- The larger plans were created with the limits of the smallest one. Only plans that still have
-- exactly those limits are raised, so anything set in the admin dashboard stays as it is.
UPDATE "Plan" SET "maxUsers" = v.users, "maxActiveWorkflows" = v.workflows, "monthlyExecutions" = v.runs
FROM (VALUES ('growth', 15, 25, 10000), ('agency', 50, 100, 50000), ('enterprise', 250, 500, 250000))
  AS v(code, users, workflows, runs)
WHERE "Plan"."code" = v.code
  AND "Plan"."maxUsers" = 5 AND "Plan"."maxActiveWorkflows" = 5 AND "Plan"."monthlyExecutions" = 1000;
