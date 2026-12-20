import { isDeepStrictEqual } from 'node:util'
import { git } from './git.js'

const protectedFile = /^(?:package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-(?:lock|workspace)\.ya?ml|bun\.lockb?|deno\.(?:lock|jsonc?)|go\.(?:mod|sum|work|work\.sum)|cargo\.(?:toml|lock)|pyproject\.toml|requirements[^/]*\.txt|pipfile(?:\.lock)?|poetry\.lock|uv\.lock|composer\.(?:json|lock)|gemfile(?:\.lock)?|pom\.xml|build\.gradle(?:\.kts)?|gradle\.lockfile|packages\.lock\.json|.*\.csproj|\.npmrc|\.yarnrc(?:\.yml)?)$/i
function manifest(work, ref, path) {
  const data = JSON.parse(git(work,'show',ref+':'+path))
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw Error('Invalid package manifest')
  delete data.scripts
  return data
}

// Compare Git objects, including both sides of renames. Never execute manifest code.
export function dependencyIssue(work, base, tree) {
  const changes = git(work,'diff','--raw','-z','--no-renames',base,tree).split('\0')
  for (let i=0; i+1<changes.length; i+=2) {
    const path = changes[i+1], name = path.split('/').at(-1)
    if (name.toLowerCase()==='package.json') {
      if (/^:100[0-7]{3} 100[0-7]{3} .* M$/.test(changes[i])) {
        try {
          if (isDeepStrictEqual(manifest(work,base,path),manifest(work,tree,path))) continue
        } catch { /* malformed manifests are blocked */ }
      }
    } else if (!protectedFile.test(name) && !path.split('/').includes('.serena')) continue
    return 'Protected dependency or tooling file: '+JSON.stringify(path)+'. Restore it. Only scripts in existing package.json files may change. Report proposed dependencies for user approval.'
  }
  return null
}
