import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// Ordinary manual releases use successful main builds. A signing retry is limited
// to the original tag push, after both tested archives have been uploaded.
export function verifyReleaseBuild(run, { tag, commit, repository, retry, windowsSigned = false }, loadJobs) {
  if (run.event !== 'push' || run.status !== 'completed' ||
      run.path !== '.github/workflows/build.yml' || run.head_sha !== commit ||
      run.repository?.full_name !== repository || !run.repository?.id ||
      run.head_repository?.id !== run.repository.id) {
    throw new Error('Expected a completed push build of the tagged commit in this repository')
  }
  if (!retry) {
    if (run.head_branch !== 'main' || run.conclusion !== 'success') {
      throw new Error('Expected a successful main build')
    }
    return run.head_sha
  }
  if (run.head_branch !== tag || run.conclusion !== 'failure' ||
      !Number.isSafeInteger(run.run_attempt) || run.run_attempt < 1) {
    throw new Error('Expected the original failed tag build')
  }
  const { jobs, total_count: count } = loadJobs(run.run_attempt)
  const expected = new Map([
    ['macOS Universal · build and test', 'success'],
    ['Windows x64 · build and test', 'success'],
    ['Publish GitHub Release / stage', 'failure'],
    ['Publish GitHub Release / publish', 'skipped']
  ])
  // Older tag builds predate the SignPath job. Never accept those for a signed Windows release.
  const signingJob = 'Sign Windows with SignPath'
  if (windowsSigned || jobs.some(job => job.name === signingJob)) {
    expected.set(signingJob, windowsSigned ? 'success' : 'skipped')
  }
  if (count !== expected.size || jobs.length !== count) throw new Error('Unexpected build jobs')
  for (const job of jobs) {
    if (job.run_id !== run.id || job.run_attempt !== run.run_attempt || job.head_sha !== commit ||
        job.status !== 'completed' || !expected.has(job.name) || expected.get(job.name) !== job.conclusion) {
      throw new Error('Both desktop builds must have passed in the same tag run')
    }
    expected.delete(job.name)
    if (job.conclusion === 'failure') {
      const failed = job.steps.filter(step => step.conclusion === 'failure')
      if (failed.length !== 1 || failed[0].name !== 'Sign macOS app and DMG, notarize and staple') {
        throw new Error('Only a failed macOS signing step can be retried')
      }
    }
  }
  return run.head_sha
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { GITHUB_REPOSITORY: repository, BUILD_RUN: id, TAG: tag, RETRY_SIGNING } = process.env
  if (!/^\d+$/.test(id)) throw new Error('Expected a numeric build run ID')
  const api = path => JSON.parse(execFileSync('gh', ['api', 'repos/' + repository + '/actions/runs/' + id + path]))
  const run = api('')
  if (String(run.id) !== id) throw new Error('Unexpected build run ID')
  const result = verifyReleaseBuild(run, {
    repository, tag, commit: process.argv[2], retry: RETRY_SIGNING === 'true',
    windowsSigned: process.env.SIGNPATH_ENABLED === 'true'
  }, attempt => api('/attempts/' + attempt + '/jobs'))
  console.log(result)
}
