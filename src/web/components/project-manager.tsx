import { useState, useRef, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { ChevronDown, ChevronUp, Folder, FolderGit2, FolderOpen, Plus, Search, ExternalLink, Square, Play, MoreHorizontal, Trash2, Info, X } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { ApiError, serviceApi } from "../api";
import { currentProjectId, projectOpenLink, projectsKey, serviceClient } from "../project-context";
import type { ProjectDirectories, ProjectSummary } from "../../shared/projects";
import { useI18n, type Locale } from "../i18n";
import { projectMessages as m } from "../i18n/projects.messages";
import { presentError } from "../presentation";
import { useUI } from "../state";
import { Button, DialogHeader, DialogCloseButton, cn } from "./ui";
import "./project-manager.css";

function refreshProjects() {
  void serviceClient.invalidateQueries({ queryKey: projectsKey });
  void serviceClient.invalidateQueries({ queryKey: ["project-status"] });
}
export function allowProjectNavigation(message: string) {
  return !Object.values(useUI.getState().files).some(files => files.length) || window.confirm(message);
}

export function presentProjectError(locale: Locale, project: ProjectSummary) {
  return project.error ? presentError(locale,new ApiError(409,project.error,project.errorCode)) : "";
}

export function ProjectPreparationNotice({ project }: { project: ProjectSummary }) {
  const { t, locale } = useI18n();
  if (!project.preparation.length && !project.error) return null;
  return <div className="project-prepare-notice" role="status"><Info size={15} aria-hidden="true" /><span>
    {project.preparation.length > 0 && <>{t(m, "prep")}：{project.preparation.map(item => t(m, item)).join("；")}</>}
    {project.error && <> {presentProjectError(locale,project)}</>}
  </span></div>;
}

function AddProject({ home = false }: { home?: boolean }) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false), [path, setPath] = useState(""), [directory, setDirectory] = useState<string | undefined>(),
    [pending, setPending] = useState(false), [error, setError] = useState<unknown>(null);
  const list = useQuery({
    queryKey:["project-directories", directory],
    queryFn:({signal})=>serviceApi<ProjectDirectories>("/api/project-directories"+(directory ? "?path="+encodeURIComponent(directory) : ""),undefined,{signal}),
    enabled:open, retry:false,
  }, serviceClient);
  const choose=(next:string)=>{setDirectory(next);setPath(next);setError(null)};
  const add=async()=>{
    if(!path.trim() || pending || (currentProjectId && !allowProjectNavigation(t(m,"discardAttachments"))))return;
    setPending(true);setError(null);
    try{
      const project=await serviceApi<ProjectSummary>("/api/projects",{path:path.trim()});
      refreshProjects();
      window.location.assign(projectOpenLink(project.id));
    }catch(error){setError(error);setPending(false)}
  };
  return <Dialog.Root open={open} onOpenChange={next=>{if(!pending){setOpen(next);if(next){setPath("");setDirectory(undefined);setError(null)}}}}>
    <Dialog.Trigger asChild><Button variant="primary" size={home?"icon":"default"} aria-label={home?t(m,"homeAdd"):undefined} data-tooltip={home?t(m,"homeAdd"):undefined}><Plus size={15} aria-hidden="true" />{!home&&t(m,"add")}</Button></Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="project-modal-overlay project-nested-overlay" />
      <Dialog.Content className="project-modal project-add-dialog" onEscapeKeyDown={e=>{if(pending)e.preventDefault()}}>
        <DialogHeader title={<Dialog.Title>{t(m,"addTitle")}</Dialog.Title>}>
          <Dialog.Close asChild><DialogCloseButton label={t(m,"close")} disabled={pending}/></Dialog.Close>
        </DialogHeader>
        <Dialog.Description className="project-modal-help">{t(m,"addHelp")}</Dialog.Description>
        <form className="project-add-form" onSubmit={e=>{e.preventDefault();void add()}}>
          <label htmlFor="project-directory">{t(m,"directory")}</label>
          <div className="project-path-field"><input id="project-directory" value={path} onChange={e=>{setPath(e.target.value);setError(null)}} autoComplete="off" disabled={pending}/>
            <Button type="button" size="small" variant="outline" onClick={()=>{if(directory===path.trim())void list.refetch();else choose(path.trim())}} disabled={!path.trim()||pending}>{t(m,"browse")}</Button></div>
          <section className="project-directories" aria-label={t(m,"directoryList")}>
            <div className="project-directory-location"><FolderOpen size={16} aria-hidden="true"/><span title={list.data?.path}>{list.data?.path??t(m,"loading")}</span>
              <Button type="button" size="icon" aria-label={t(m,"parent")} title={t(m,"parent")} disabled={!list.data?.parent||pending} onClick={()=>choose(list.data!.parent!)}><ChevronUp size={16}/></Button>
            </div>
            {list.isPending ? <p className="project-empty">{t(m,"loading")}</p> : list.error ? <p className="project-error" role="alert">{t(m,"directoryFailed")}：{presentError(locale,list.error)}</p> :
              <div className="project-directory-entries">{list.data?.entries.map(entry=><button type="button" key={entry.path} onClick={()=>choose(entry.path)} disabled={pending}><Folder size={15} aria-hidden="true"/><span>{entry.name}</span></button>)}
                {!list.data?.entries.length && <p className="project-empty">{t(m,"emptyDirectories")}</p>}
                {list.data?.limited && <p className="project-empty">{t(m,"limitedDirectories")}</p>}</div>}
          </section>
          {!!error && <p className="project-error" role="alert">{presentError(locale,error)}</p>}
          <div className="project-modal-actions"><Dialog.Close asChild><Button type="button" size="default" variant="outline" disabled={pending}>{t(m,"cancel")}</Button></Dialog.Close>
            <Button type="submit" size="default" variant="primary" disabled={!path.trim()||pending}>{pending?t(m,"starting"):t(m,"addOpen")}</Button></div>
        </form>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

type Confirmation = { kind: "stop" | "remove"; project: ProjectSummary };

function ProjectPathDetails({project,error}:{project:ProjectSummary;error:unknown}) {
  const {t,locale}=useI18n();
  return <><div className="project-row-path" title={project.path}>{project.path}</div>
    {project.preparation.length>0&&<p className="project-row-warning">{t(m,"prep")} · {project.preparation.map(item=>t(m,item)).join(" · ")}</p>}
    {project.error&&<p className="project-row-warning">{presentProjectError(locale,project)}</p>}
    {!!error&&<p className="project-error" role="alert">{presentError(locale,error)}</p>}</>;
}

export function ProjectManagerContent({ dialog=false,onClose,notice }: {dialog?:boolean;onClose?:()=>void;notice?:ReactNode}) {
  const { t,locale }=useI18n();
  const list=useQuery({queryKey:projectsKey,queryFn:({signal})=>serviceApi<ProjectSummary[]>("/api/projects",undefined,{signal}),
    refetchInterval:1500,retry:false},serviceClient);
  const [search,setSearch]=useState(""),[pending,setPending]=useState<string|null>(null),
    [confirm,setConfirm]=useState<Confirmation|null>(null),[error,setError]=useState<{id:string;value:unknown}|null>(null);
  const opener=useRef<HTMLElement|null>(null), searchInput=useRef<HTMLInputElement>(null);
  const projects=list.data??[], taskTotal=projects.reduce((sum,p)=>sum+(p.activeTasks??0),0), visible=projects.filter(p=>`${p.name}\n${p.path}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  const act=async(project:ProjectSummary, action:"start"|"stop"|"remove",confirmed=false)=>{
    if(pending)return false;
    setPending(project.id);setError(null);
    try{
      await serviceApi("/api/projects/"+project.id+"/"+action,action==="start"?{}:{confirmed});
      if(action==="remove"&&!dialog)opener.current=null;
      setConfirm(null);refreshProjects();
      return true;
    } catch(value){
      if(value instanceof ApiError && value.code==="PROJECT_STOP_CONFIRMATION_REQUIRED"){
        const current=await serviceApi<ProjectSummary>("/api/projects/"+project.id).catch(()=>project);
        setConfirm({kind:"stop",project:current});
      } else {setError({id:project.id,value});setConfirm(null)}
      refreshProjects();
      return false;
    }finally{setPending(null)}
  };
  const stop=(project:ProjectSummary)=>{if(project.active)setConfirm({kind:"stop",project});else void act(project,"stop")};
  const removal=(project:ProjectSummary)=>setConfirm({kind:"remove",project});
  return <section className={cn("project-manager-content",dialog&&"inside-dialog")}>
    {dialog ? <div className="project-manager-heading"><div><h1>{t(m,"all")}</h1><p>{t(m,"description")}</p></div><AddProject/></div> : null}
    {notice}
    {!dialog && <div className="home-project-toolbar"><div className="home-project-heading"><h1>{t(m,"projectsTitle")}</h1>{list.data&&<span>({projects.length})</span>}</div>{list.data&&<div className="home-project-summary"><span>{t(m,"homeRunning",{count:projects.filter(p=>p.status==="running").length})}</span><span>{taskTotal?t(m,taskTotal===1?"homeTaskOne":"homeTaskSummary",{count:taskTotal}):t(m,"homeNoTasks")}</span></div>}<div className="home-project-tools"><div className="project-search"><Search size={15} aria-hidden="true"/><input ref={searchInput} type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder={t(m,"homeSearch")} aria-label={t(m,"homeSearch")}/>{search&&<Button type="button" size="icon" className="home-clear" aria-label={t(m,"clearSearch")} data-tooltip={t(m,"clearSearch")} onClick={()=>{setSearch("");searchInput.current?.focus()}}><X size={14} aria-hidden="true"/></Button>}</div><AddProject home/></div></div>}
    {dialog && <div className="project-manager-tools">{list.data&&<div className="project-manager-counts"><span>{t(m,"count",{count:projects.length})}</span>
      <span className="project-state running"><i/>{t(m,"runningCount",{count:projects.filter(p=>p.status==="running").length})}</span>
      <span>{t(m,"tasksCount",{count:projects.reduce((sum,p)=>sum+(p.activeTasks??0),0)})}</span></div>}
      <label className="project-search"><Search size={15} aria-hidden="true"/><input type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder={t(m,"search")} aria-label={t(m,"search")}/></label></div>}
    {list.isPending && <p className="project-empty" role="status">{t(m,"loading")}</p>}
    {list.error && <div className="project-error" role="alert">{t(m,"readingFailed")}：{presentError(locale,list.error)} <Button size="small" onClick={()=>void list.refetch()}>{t(m,"retry")}</Button></div>}
    {!list.isPending && !list.error && <div className="project-table">
      <div className="project-table-heading"><span>{t(m,dialog?"repository":"homeName")}</span>{!dialog&&<span>{t(m,"homePath")}</span>}<span>{t(m,dialog?"runtime":"homeStatus")}</span><span>{t(m,dialog?"tasks":"homeTasks")}</span><span>{t(m,"actions")}</span></div>
      {visible.map(project=>{
        const busy=pending===project.id||project.status==="starting"||project.status==="stopping";
        const isCurrent=project.id===currentProjectId, running=project.status==="running";
        return <div className="project-table-row" key={project.id} data-project-id={project.id}>
          <div className="project-row-identity">{dialog&&<span className="project-repo-icon"><FolderGit2 size={18} aria-hidden="true"/></span>}
            <div><div className="project-row-name"><strong>{project.name}</strong>{isCurrent&&<span className="project-current-tag">{t(m,"current")}</span>}</div>
              {dialog&&<ProjectPathDetails project={project} error={error?.id===project.id?error.value:null}/>}</div>
          </div>
          {!dialog&&<div className="home-path-group"><ProjectPathDetails project={project} error={error?.id===project.id?error.value:null}/></div>}
          <span className={cn("project-state",project.status)}><i/>{t(m,!dialog&&running?"homeRunningStatus":project.status)}</span>
          <span className="project-task-count">{dialog?(project.activeTasks===null?"—":t(m,"activeTasks",{count:project.activeTasks})):<><span aria-hidden="true"><span className="home-task-short">{project.activeTasks??"—"}</span><span className="home-task-full">{project.activeTasks===null?t(m,"homeTaskUnknown"):t(m,project.activeTasks===1?"homeTaskOne":"homeTaskCount",{count:project.activeTasks})}</span></span><span className="sr-only">{project.activeTasks===null?t(m,"taskUnavailable"):t(m,project.activeTasks===1?"homeTaskOne":"homeTaskCount",{count:project.activeTasks})}</span></>}</span>
          <div className="project-row-actions">
            {!dialog ? <Button asChild size="icon" data-tooltip={t(m,"homeOpen")}><a href={projectOpenLink(project.id)} aria-label={t(m,"homeOpen")} onClick={e=>{if(!e.metaKey&&!e.ctrlKey&&!e.shiftKey&&!e.altKey&&!allowProjectNavigation(t(m,"discardAttachments")))e.preventDefault()}}><FolderOpen size={17}/></a></Button> : isCurrent ? <Button size="small" variant="outline" disabled={busy||!!pending} onClick={()=>{void act(project,"start").then(ok=>{if(ok)onClose?.()})}}>{t(m,"open")}</Button> :
              <Button asChild size="small" variant="outline"><a href={projectOpenLink(project.id)} onClick={e=>{if(!e.metaKey&&!e.ctrlKey&&!e.shiftKey&&!e.altKey&&!allowProjectNavigation(t(m,"discardAttachments")))e.preventDefault()}}>{t(m,"open")}</a></Button>}
            <Button asChild size="icon" title={dialog?t(m,"newTab"):undefined} data-tooltip={!dialog?t(m,"newTab"):undefined}><a href={projectOpenLink(project.id)} target="_blank" rel="noopener" aria-label={t(m,"newTab")}><ExternalLink size={15}/></a></Button>
            <Button size="icon" disabled={busy||!!pending} aria-label={t(m,dialog?(running?"stop":"start"):(running?"homeStop":"homeStart"))} title={dialog?t(m,running?"stop":"start"):undefined} data-tooltip={!dialog?t(m,running?"homeStop":"homeStart"):undefined} onClick={e=>{opener.current=e.currentTarget;if(running)stop(project);else void act(project,"start")}}>
              {running?<Square size={15}/>:<Play size={15}/>}
            </Button>
            <Menu.Root><Menu.Trigger asChild><Button size="icon" disabled={busy||!!pending} title={dialog?t(m,"more"):undefined} aria-label={t(m,dialog?"more":"homeMore")} data-tooltip={!dialog?t(m,"homeMore"):undefined} onFocus={e=>{opener.current=e.currentTarget}} onPointerDown={e=>{opener.current=e.currentTarget}}><MoreHorizontal size={16}/></Button></Menu.Trigger>
              <Menu.Portal><Menu.Content className="project-context-menu" align="end" sideOffset={5}>
                <Menu.Item onSelect={()=>removal(project)}><Trash2 size={14}/>{t(m,dialog?"remove":"homeRemove")}</Menu.Item>
              </Menu.Content></Menu.Portal></Menu.Root>
          </div>
        </div>
      })}
      {!visible.length&&<p className="project-empty">{t(m,dialog?(projects.length?"noMatches":"empty"):(projects.length?"homeNoMatches":"homeEmpty"),{search:search.trim()})}</p>}
    </div>}
    <p className="project-manager-footnote"><Info size={14} aria-hidden="true"/>{t(m,"independent")}</p>
    <Dialog.Root open={!!confirm} onOpenChange={v=>{if(!v&&!pending)setConfirm(null)}}>
      <Dialog.Portal><Dialog.Overlay className="project-modal-overlay project-nested-overlay"/>
        <Dialog.Content className="project-modal project-confirm-dialog" onEscapeKeyDown={e=>{if(pending)e.preventDefault()}} onCloseAutoFocus={e=>{const target=opener.current?.isConnected?opener.current:(!dialog?searchInput.current:null);if(target){e.preventDefault();target.focus()}}}>
          {confirm&&<><DialogHeader title={<Dialog.Title>{t(m,confirm.kind==="stop"?(dialog?"stopTitle":"homeStopTitle"):(dialog?"removeTitle":"homeRemoveTitle"))}</Dialog.Title>}>
            <Dialog.Close asChild><DialogCloseButton label={t(m,"close")} disabled={!!pending}/></Dialog.Close></DialogHeader>
            <div className="project-confirm-body"><strong>{confirm.project.name}</strong><p className="project-row-path">{confirm.project.path}</p>
              <Dialog.Description>{t(m,confirm.kind==="stop"?(dialog?"stopEffect":"homeStopEffect"):confirm.project.status==="running"?(dialog?"stopFirst":"homeStopFirst"):"removeEffect")}</Dialog.Description>
              <div className="project-modal-actions"><Dialog.Close asChild><Button type="button" variant="outline" size="default" disabled={!!pending}>{t(m,"cancel")}</Button></Dialog.Close>
                <Button variant="primary" size="default" disabled={!!pending} onClick={()=>{
                  if(confirm.kind==="remove" && confirm.project.status==="running"){setConfirm({kind:"stop",project:confirm.project});return}
                  void act(confirm.project,confirm.kind,true);
                }}>{t(m,confirm.kind==="stop"||confirm.project.status==="running"?(dialog?"stop":"homeStop"):(dialog?"remove":"homeRemove"))}</Button></div>
            </div></>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </section>;
}

export function ProjectSwitcher({name,path}:{name:string;path?:string}) {
  const { t }=useI18n();
  const [open,setOpen]=useState(false);
  return <Dialog.Root open={open} onOpenChange={setOpen}>
    <Dialog.Trigger asChild><button type="button" className="current-project project-switcher" title={path??name} aria-label={t(m,"openPanel")+" · "+name}>
      <Folder size={13} aria-hidden="true"/><span>{name}</span><ChevronDown size={13} aria-hidden="true"/>
    </button></Dialog.Trigger>
    <Dialog.Portal><Dialog.Overlay className="project-modal-overlay"/><Dialog.Content className="project-modal project-manager-dialog">
      <DialogHeader title={<Dialog.Title>{t(m,"title")}</Dialog.Title>}><Dialog.Close asChild><DialogCloseButton label={t(m,"close")}/></Dialog.Close></DialogHeader>
      <Dialog.Description className="sr-only">{t(m,"description")}</Dialog.Description>
      <ProjectManagerContent dialog onClose={()=>setOpen(false)}/>
    </Dialog.Content></Dialog.Portal>
  </Dialog.Root>;
}
