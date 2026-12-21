import { read, save } from './store.js'
import fs from 'node:fs'

const strings=['instructions','planPrompt','buildPrompt','fixPrompt','reviewPrompt','repo','base','workDirectory','model','opencodeExecutable','opencodeConfig','opencodeData','contextLimit','fixContextThreshold','maxFixAttempts','idleTimeout','commandTimeout','agentTimeout','polystrataPort','preflight','setup','format','checks']
const flags=['plan','chain','push','eslintFix']

export function profileSettings(value) {
  const result={}
  for(const key of strings) if(typeof value?.[key]==='string') result[key]=value[key]
  for(const key of flags) if(typeof value?.[key]==='boolean') result[key]=value[key]
  return result
}

export function listProfiles(file) {
  return fs.existsSync(file)?read(file):[]
}

function validName(raw) {
  const name=typeof raw==='string'?raw.trim():''
  if(!name || name.length>80 || /[\r\n\0]/.test(name)) throw Error('Укажите название профиля (до 80 символов).')
  return name
}

export function saveProfile(file,{name:raw,settings,replace=false}) {
  const name=validName(raw), profiles=listProfiles(file)
  const index=profiles.findIndex(p=>p.name===name)
  if(index>=0 && !replace) throw Error('Профиль уже существует.')
  const profile={name,settings:profileSettings(settings)}
  if(index<0) profiles.push(profile)
  else profiles[index]=profile
  save(file,profiles)
  return profiles
}

export function deleteProfile(file,raw) {
  const name=validName(raw)
  const profiles=listProfiles(file).filter(p=>p.name!==name)
  save(file,profiles)
  return profiles
}
