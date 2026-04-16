# [Workflow Name] Flow

## Actors
- **[Actor 1]:** [Role and responsibilities]
- **[Actor 2]:** [Role and responsibilities]

## Flow Diagram
```mermaid
sequenceDiagram
    participant U as [Actor 1]
    participant S as [Actor 2]
    participant DB as [Storage]

    U->>S: [Trigger]
    S->>DB: [Query]
    DB-->>S: [Data]
    S-->>U: [Response]
```

## Detailed Steps

### Happy Path
1. [Step 1 — what happens, who does it]
2. [Step 2]
3. [Step 3]

**Code:** `File.ts:lines`

### Unhappy Paths

#### Error: [Error Type]
**When:** [Condition that causes this]
**Behaviour:** [What the system does]
**Recovery:** [How to resolve]

#### Error: [Error Type 2]
**When:** [Condition]
**Behaviour:** [System behaviour]
**Recovery:** [Resolution]

## Preconditions
- [What must be true before this flow starts]

## Postconditions
- [What state the system is in after a successful flow]

---
**Last Updated:** [Date]
**Reviewed By:** [SME name]
**Interview Session:** [Session ID]
