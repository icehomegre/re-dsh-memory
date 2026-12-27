/** Dedicated DSH Workspace placement for internal consolidation audit Sessions. */

import { mkdirSync, realpathSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { canonicalWorkspaceCwd } from './memory-store.ts'

export const CONSOLIDATION_WORKSPACE_TITLE = 'Memory Consolidation'
export const CONSOLIDATION_WORKSPACE_DIRECTORY = 'consolidator-workspace'

/** Match only the plugin-owned operational cwd without resolving arbitrary Session paths. */
export function isConsolidationWorkspaceCwd(cwd: string | undefined, directory: string): boolean {
  if (cwd === undefined || !isAbsolute(cwd)) return false
  return canonicalWorkspaceCwd(cwd) === canonicalWorkspaceCwd(directory)
}

export interface MemoryWorkspace {
  /** DSH 0.2–0.3 exposed the Workspace directory directly. */
  readonly path?: string
  /** DSH 0.4 resolves the directory through the default environment. */
  readonly defaultEnvironmentId?: string
  attachSession(sessionId: SessionId): Promise<void>
}

export interface MemoryWorkspaceCreator {
  create(path: string, title?: string): Promise<MemoryWorkspace>
  readonly environments?: {
    mainDirectory(id: string): string
  }
}

/** DSH registry capabilities shared by worker placement and Session archive filtering. */
export interface MemoryWorkspaceRegistry extends MemoryWorkspaceCreator {
  readonly archivedSessionIds: readonly string[]
}

function workspaceDirectory(registry: MemoryWorkspaceCreator, workspace: MemoryWorkspace): string {
  if (workspace.path !== undefined) return workspace.path
  if (workspace.defaultEnvironmentId !== undefined) {
    const directory = registry.environments?.mainDirectory(workspace.defaultEnvironmentId)
    if (directory !== undefined) return directory
  }
  throw new Error('consolidation Workspace did not expose its default environment directory')
}

export interface PreparedConsolidationWorkspace {
  readonly cwd: string
  attachSession(sessionId: SessionId): Promise<void>
}

export interface ConsolidationWorkspacePlacement {
  prepare(): Promise<PreparedConsolidationWorkspace>
}

/** Keep worker logs physically separate and attach them to a native DSH Workspace when available. */
export class DedicatedConsolidationWorkspace implements ConsolidationWorkspacePlacement {
  constructor(
    readonly directory: string,
    private readonly getRegistry: () => MemoryWorkspaceCreator | undefined = () => undefined,
  ) {}

  async prepare(): Promise<PreparedConsolidationWorkspace> {
    mkdirSync(this.directory, { recursive: true, mode: 0o700 })
    const directory = realpathSync(this.directory)
    const registry = this.getRegistry()
    if (registry === undefined) {
      return { cwd: directory, attachSession: async () => undefined }
    }
    const workspace = await registry.create(directory, CONSOLIDATION_WORKSPACE_TITLE)
    const workspacePath = workspaceDirectory(registry, workspace)
    if (workspacePath !== directory) {
      throw new Error(`consolidation Workspace resolved to an unexpected path: ${workspacePath}`)
    }
    return {
      cwd: workspacePath,
      attachSession: sessionId => workspace.attachSession(sessionId),
    }
  }
}
