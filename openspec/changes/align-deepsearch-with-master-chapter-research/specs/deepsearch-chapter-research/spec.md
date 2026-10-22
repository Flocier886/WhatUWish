## ADDED Requirements

### Requirement: DeepSearch SHALL organize broad research as bounded chapters

DeepSearch MUST use the migrated master-style query planning behavior to turn a broad research task into a bounded, ordered set of chapters. Each chapter MUST have a stable internal identifier, title, research task, order, and one or more normalized search queries. If planning is empty or invalid, the tool MUST use the bounded fallback for the original research task instead of creating an unbounded or empty run.

#### Scenario: Planning creates independent research chapters
- **WHEN** a research task contains multiple independent aspects
- **THEN** DeepSearch creates separate ordered chapters with chapter-specific research tasks and search queries
- **AND** each chapter can be processed without requiring a general-purpose sub-agent runtime

#### Scenario: Invalid planning falls back safely
- **WHEN** the planning model returns empty, malformed, duplicate, or over-budget chapter data
- **THEN** DeepSearch normalizes, bounds, and de-duplicates the result
- **AND** it falls back to a bounded original-task chapter when no valid chapter remains

### Requirement: Chapters SHALL process their own queries and materials concurrently within bounded limits

DeepSearch MUST run independent chapters concurrently subject to configured runtime limits. Within a chapter, its normalized search queries MUST be eligible for the migrated master-style bounded concurrent search and de-duplication behavior. A chapter MUST own the association between its queries, candidate sources, fetched documents, and chapter summary.

#### Scenario: Multiple chapters run in parallel
- **WHEN** the plan contains more than one chapter and the runtime has available concurrency capacity
- **THEN** independent chapter searches and material processing overlap
- **AND** no chapter consumes another chapter's query, source, document, or summary state

#### Scenario: Query results are de-duplicated within a chapter
- **WHEN** multiple queries in one chapter return the same source or document
- **THEN** the chapter retains one stable source/document identity while preserving its query association
- **AND** duplicate content is not repeatedly sent to the chapter summarizer

#### Scenario: Cancellation or budget limit is reached
- **WHEN** the run is cancelled or the chapter/search/fetch budget is exhausted
- **THEN** DeepSearch stops work that has not started, preserves completed chapter facts, and returns the existing controlled cancellation or partial-delivery semantics

### Requirement: Each chapter SHALL summarize its own fetched material before final composition

After a chapter obtains fetched material, DeepSearch MUST apply the migrated master chapter-summary prompt or behavior to produce a bounded chapter summary. The summary MUST retain source identifiers or public links, key facts, relevant limitations, and enough context for final composition. The final composition MUST receive chapter summaries and their source relationships as its primary research input, rather than the complete raw body of every fetched source.

#### Scenario: Chapter summary is produced from chapter materials
- **WHEN** a chapter has successfully fetched one or more sources
- **THEN** the chapter summarizer receives only that chapter's bounded materials and task
- **AND** the resulting summary contains traceable source references and controlled limitations

#### Scenario: Final composition receives processed branch results
- **WHEN** all eligible chapters finish or reach a controlled terminal state
- **THEN** the final composition input is ordered chapter summaries plus source relationships and necessary run context
- **AND** it does not rebuild one unbounded prompt from all raw fetched bodies

#### Scenario: Optional chapter reflection adds a missing query
- **WHEN** the migrated master-style chapter reflection determines that a chapter lacks material and returns a valid new query
- **THEN** only that chapter performs the bounded supplementary search and summary update
- **AND** the new query is de-duplicated and remains linked to that chapter

### Requirement: Chapter failures SHALL preserve independent successful work

DeepSearch MUST isolate chapter failures. A failed chapter MUST expose only a controlled failure state and limitation, while successful chapters and their source facts remain available for final composition or partial delivery. A failed chapter MUST NOT clear the complete run's sources, summaries, artifacts, or other chapter state.

#### Scenario: One chapter fails while others succeed
- **WHEN** one chapter's search, fetch, or summary operation fails
- **THEN** other eligible chapters continue or complete within the run budget
- **AND** the final result records the failed chapter limitation while retaining successful chapter output

#### Scenario: Final composition fails after chapter processing
- **WHEN** one or more chapters have usable summaries or fetched sources but the final composition model fails
- **THEN** DeepSearch returns the existing controlled partial disposition and a readable source/material artifact when available
- **AND** it does not claim that a complete synthesized report was generated

#### Scenario: No chapter yields usable material
- **WHEN** all chapters fail or produce no fetchable source
- **THEN** DeepSearch returns the existing no-source failure semantics
- **AND** it does not create a successful or misleading empty report artifact

### Requirement: Chapter research SHALL preserve source traceability and runtime safety

Every chapter summary and final delivery MUST retain a stable relationship to its originating query and source identity. Public observations, Runtime Events, Replay DTOs, and frontend state MUST contain only the approved bounded presentation fields. Raw webpage bodies, full prompts, original model responses, credentials, filesystem paths, storage locators, and unbounded chapter state MUST remain private to the Python or backend boundary.

#### Scenario: Source relationship is retained through final delivery
- **WHEN** a source contributes to a chapter summary and final artifact
- **THEN** the system can identify the chapter, source ID, public URL or approved citation, and controlled source status
- **AND** the relationship remains available in the approved Artifact/Runtime delivery projection

#### Scenario: Runtime presentation is safe and replayable
- **WHEN** a chapter progress or completion fact is published live or reconstructed from History Replay
- **THEN** Live and Replay use the same versioned backend-owned presentation contract
- **AND** neither projection includes raw body text, prompt text, original model payloads, or storage locator fields

### Requirement: DeepSearch SHALL remain a tool with existing Rich Runtime contracts

The chapter implementation MUST remain behind the existing DeepSearch Rich Tool entry point and MUST continue returning the existing versioned request/result/SSE and Artifact delivery contracts unless a separately approved contract change is required. It MUST NOT introduce a general-purpose sub-agent dispatcher or make the main Agent responsible for chapter internals.

#### Scenario: ReAct invokes chapter DeepSearch as one tool
- **WHEN** the main Agent selects DeepSearch for a research request
- **THEN** the chapter workflow runs behind the existing DeepSearch tool adapter
- **AND** the main Agent receives one controlled tool observation/result rather than chapter sub-agent invocations

#### Scenario: Existing history remains readable
- **WHEN** History Replay reads a run created before the chapter migration
- **THEN** legacy DeepSearch presentation kinds remain supported by the mapper/projector
- **AND** new chapter facts do not require rewriting historical ledger rows
