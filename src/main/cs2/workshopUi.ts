// Envio para a Workshop pela janela oficial do CS2 (Workshop Manager do editor). A Forja não monta
// o pacote: quem empacota e envia é o próprio editor. A Forja só aperta os botões e preenche os
// campos pelos nomes que o editor expõe para acessibilidade (UI Automation do Windows), e só aperta
// "Submit" quando a pessoa confirma na Forja.

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'

import type { WorkshopFill, WorkshopForm, WorkshopSubmitResult } from '@shared/types'
export type { WorkshopFill, WorkshopForm, WorkshopSubmitResult }

export interface WorkshopUi {
  state(): Promise<{ editor: boolean; doc: string | null; manager: boolean; form: boolean }>
  prepare(fill: WorkshopFill): Promise<WorkshopForm>
  /** Abre o editor (esperando o CS2 terminar de abrir), abre a skin e aperta Inspect. */
  openItem(item: string): Promise<{ doc: string | null }>
  capture(): Promise<void>
  /** Miniatura a partir de uma imagem do computador (botão Browse do formulário). */
  cover(file: string): Promise<void>
  submit(title: string): Promise<WorkshopSubmitResult>
  cancel(): Promise<void>
  /** Traz a janela (da Forja) para a frente, vencendo o bloqueio de foco do Windows. */
  front(hwnd: string): Promise<void>
  published(): Promise<{ id: string; title: string }[]>
  stop(): void
}

const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class ForjaWin {
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint f, int x, int y, uint d, UIntPtr e);
  public static void Front(IntPtr h) { if (IsIconic(h)) ShowWindow(h, 9); keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, 2, UIntPtr.Zero); SetForegroundWindow(h); }
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string c, string t);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr p, IntPtr a, string c, string t);
  [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr h, int i);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, string l);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  public static void Text(IntPtr h, string t) { SendMessage(h, 0x000C, IntPtr.Zero, t); }
  public static void Press(IntPtr h) { PostMessage(h, 0x00F5, IntPtr.Zero, IntPtr.Zero); }
  public static void Click(int x, int y) { SetCursorPos(x, y); mouse_event(2, 0, 0, 0, UIntPtr.Zero); mouse_event(4, 0, 0, 0, UIntPtr.Zero); }
}
'@
# coordenadas da acessibilidade e do mouse na mesma escala (telas com zoom do Windows)
$null = [ForjaWin]::SetProcessDPIAware()
$A = [System.Windows.Automation.AutomationElement]
$S = [System.Windows.Automation.TreeScope]
$CT = [System.Windows.Automation.ControlType]
function N($n) { New-Object System.Windows.Automation.PropertyCondition($A::NameProperty, $n) }
function T($t) { New-Object System.Windows.Automation.PropertyCondition($A::ControlTypeProperty, $t) }
function NT($n, $t) { New-Object System.Windows.Automation.AndCondition((N $n), (T $t)) }
function Inv($e) { $e.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke() }
function Val($e) { try { return $e.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value } catch { return '' } }
function Top($name) { $A::RootElement.FindFirst($S::Children, (N $name)) }
function Editor { Top 'Counter-Strike 2 Workshop Item Editor' }
function Manager { Top 'Counter-Strike 2 Workshop Manager' }
function Form { $m = Manager; if (-not $m) { return $null }; $all = $m.FindAll($S::Children, (T $CT::Window)); foreach ($w in $all) { if ($w.Current.Name -like 'Workshop Publish*') { return $w } }; return $null }
function Doc { $e = Editor; if (-not $e) { return $null }; foreach ($d in $e.FindAll($S::Descendants, (T $CT::DataItem))) { if ($d.Current.Name -like '*.econitem') { return $d.Current.Name } }; return $null }
function WaitFor($fn, $ms) { $t = [DateTime]::Now.AddMilliseconds($ms); while ([DateTime]::Now -lt $t) { $r = & $fn; if ($r) { return $r }; Start-Sleep -Milliseconds 300 }; return $null }
function Out($o) { [Console]::Out.WriteLine('ok ' + ($o | ConvertTo-Json -Compress -Depth 5)) }
function SelectIn($form, $comboName, $value) {
  $cb = $form.FindFirst($S::Descendants, (NT $comboName $CT::ComboBox))
  if (-not $cb) { throw "Campo nao encontrado: $comboName" }
  if ((Val $cb) -eq $value) { return }
  $it = $cb.FindFirst($S::Descendants, (NT $value $CT::ListItem))
  if (-not $it) { throw "Opcao nao encontrada em $($comboName): $value" }
  $it.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select()
  Start-Sleep -Milliseconds 300
  if ((Val $cb) -eq $value) { return }
  # às vezes a lista ignora a escolha direta: abre com o mouse e desce até a opção
  $names = @($cb.FindAll($S::Descendants, (T $CT::ListItem)) | ForEach-Object { $_.Current.Name }); $to = [array]::IndexOf($names, $value)
  [ForjaWin]::Front([IntPtr](Manager).Current.NativeWindowHandle); Start-Sleep -Milliseconds 400
  ClickEl $cb; Start-Sleep -Milliseconds 400; [System.Windows.Forms.SendKeys]::SendWait('{HOME}')
  for ($i = 0; $i -lt $to; $i++) { [System.Windows.Forms.SendKeys]::SendWait('{DOWN}'); Start-Sleep -Milliseconds 40 }
  [System.Windows.Forms.SendKeys]::SendWait('{ENTER}'); Start-Sleep -Milliseconds 600
  if ((Val $cb) -ne $value) { throw 'ARMA_NAO_MARCOU' }
}
function Read-Form($f) {
  $vis = $null
  foreach ($v in @('Public', 'Friends-Only', 'Hidden')) { $r = $f.FindFirst($S::Descendants, (NT $v $CT::RadioButton)); if ($r -and $r.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Current.IsSelected) { $vis = $v } }
  $cta = $f.FindFirst($S::Descendants, (NT 'Call to Arms' $CT::ComboBox))
  $opts = @(); if ($cta) { foreach ($i in $cta.FindAll($S::Descendants, (T $CT::ListItem))) { $opts += $i.Current.Name } }
  $files = @(); $size = ''
  foreach ($l in $f.FindAll($S::Descendants, (T $CT::List))) { foreach ($i in $l.FindAll($S::Children, (T $CT::ListItem))) { if ($i.Current.Name -match '[\\/]') { $files += $i.Current.Name } } }
  foreach ($t in $f.FindAll($S::Children, (T $CT::Text))) { if ($t.Current.Name -match '^[\d.]+ (KB|MB|GB)$') { $size = $t.Current.Name } }
  return @{
    doc = (Doc); title = (Val ($f.FindFirst($S::Descendants, (NT 'Title:' $CT::Edit)))); description = (Val ($f.FindFirst($S::Descendants, (NT 'Description:' $CT::Edit))))
    visibility = $vis; weapon = (Val ($f.FindFirst($S::Descendants, (NT 'Weapon Tags' $CT::ComboBox)))); callToArms = (Val $cta); callToArmsOptions = $opts; files = $files; size = $size
  }
}
function Dialog-Texts($m) {
  $out = @()
  foreach ($w in $m.FindAll($S::Descendants, (T $CT::Window))) {
    if ($w.Current.Name -like 'Workshop Publish*') { continue }
    $txt = @($w.Current.Name); foreach ($t in $w.FindAll($S::Descendants, (T $CT::Text))) { if ($t.Current.Name) { $txt += $t.Current.Name } }
    $out += ($txt -join ' | ')
  }
  return ,$out
}
function Published {
  $m = Manager; if (-not $m) { return ,@() }
  $rows = @(); $cur = $null
  foreach ($d in $m.FindAll($S::Descendants, (T $CT::DataItem))) {
    if ($d.Current.Name -match '^\d{6,}$') { $cur = @{ id = $d.Current.Name; title = $null }; $rows += $cur }
    elseif ($cur -and $null -eq $cur.title) { $cur.title = $d.Current.Name }
  }
  return ,$rows
}
function ClickEl($el) { $r = $el.Current.BoundingRectangle; [ForjaWin]::Click([int]($r.X + [Math]::Min(60, $r.Width / 2)), [int]($r.Y + $r.Height / 2)) }
function IsDoc($item) { $d = Doc; return ($d -and ($d -replace '\\', '/').EndsWith('/' + $item + '.econitem')) }
function Close-Form { $f = Form; if ($f) { Inv ($f.FindFirst($S::Descendants, (NT 'Cancel' $CT::Button))); $d = WaitFor { (Manager).FindFirst($S::Descendants, (N 'Cancel File Upload?')) } 3000; if ($d) { Inv ($d.FindFirst($S::Descendants, (NT 'Yes' $CT::Button))) }; $null = WaitFor { -not (Form) } 5000 } }
# o formulario traz os arquivos da skin que estava aberta quando o Workshop Manager abriu
function FilesOf($f, $item) { $x = @((Read-Form $f).files | Where-Object { $_ -like '*.econitem' }); return ($x.Count -gt 0 -and -not ($x | Where-Object { -not ($_ -replace '\\', '/').EndsWith('/' + $item + '.econitem') })) }
[Console]::Out.WriteLine('pronto')
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $sp = $line.IndexOf(' '); if ($sp -lt 0) { $cmd = $line; $arg = $null } else { $cmd = $line.Substring(0, $sp); $arg = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($line.Substring($sp + 1))) | ConvertFrom-Json }
  try {
    switch ($cmd) {
      'state' { Out @{ editor = [bool](Editor); doc = (Doc); manager = [bool](Manager); form = [bool](Form) } }
      'prepare' {
        $e = Editor; if (-not $e) { throw 'EDITOR_FECHADO' }
        $doc = Doc
        if (-not $doc -or -not ($doc -replace '\\', '/').EndsWith('/' + $arg.item + '.econitem')) { throw ('DOC_ERRADO ' + $doc) }
        $f = Form
        if ($f -and -not (FilesOf $f $arg.item)) { Close-Form; $f = $null }
        if (-not $f) {
          $m = Manager; if ($m) { $m.GetCurrentPattern([System.Windows.Automation.WindowPattern]::Pattern).Close(); $null = WaitFor { -not (Manager) } 8000 }
          if (-not (Manager)) { Inv ($e.FindFirst($S::Descendants, (NT 'Publish' $CT::Button))); if (-not (WaitFor { Manager } 30000)) { throw 'MANAGER_NAO_ABRIU' } }
          Start-Sleep -Milliseconds 800
          Inv ((Manager).FindFirst($S::Descendants, (NT 'New' $CT::Button)))
          $f = WaitFor { Form } 60000; if (-not $f) { throw 'FORM_NAO_ABRIU' }
          Start-Sleep -Milliseconds 1500
          if (-not (FilesOf $f $arg.item)) { throw 'ARQUIVOS_DE_OUTRA' }
        }
        $f.FindFirst($S::Descendants, (NT 'Title:' $CT::Edit)).GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($arg.title)
        $f.FindFirst($S::Descendants, (NT 'Description:' $CT::Edit)).GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($arg.description)
        $f.FindFirst($S::Descendants, (NT $arg.visibility $CT::RadioButton)).GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select()
        # o nome que não existe na lista fica como veio do item; se existe, tem de ficar marcado
        try { SelectIn $f 'Weapon Tags' $arg.weapon } catch { if ($_.Exception.Message -eq 'ARMA_NAO_MARCOU') { throw }; if (-not (Val ($f.FindFirst($S::Descendants, (NT 'Weapon Tags' $CT::ComboBox))))) { throw } }
        if ($arg.callToArms) { SelectIn $f 'Call to Arms' $arg.callToArms }
        Start-Sleep -Milliseconds 400
        Out (Read-Form $f)
      }
      'open' {
        # abre a skin no editor (filtro do Outliner + clique) e aperta Inspect, com teclado e mouse de verdade
        $e = WaitFor { Editor } 240000; if (-not $e) { throw 'EDITOR_NAO_ABRIU' }
        if (-not (IsDoc $arg.item)) {
          $o = WaitFor { $x = (Editor).FindFirst($S::Descendants, (N 'Outliner')); if ($x) { $c = $x.FindFirst($S::Descendants, (T $CT::Text)); if ($c -and $c.Current.Name -match ' of [1-9]') { $x } } } 120000
          if (-not $o) { throw 'LISTA_NAO_CARREGOU' }
          Start-Sleep -Milliseconds 1500
          [ForjaWin]::Front([IntPtr]$e.Current.NativeWindowHandle); Start-Sleep -Milliseconds 500
          ClickEl ($o.FindFirst($S::Descendants, (T $CT::Edit))); Start-Sleep -Milliseconds 300
          [System.Windows.Forms.SendKeys]::SendWait('^a'); [System.Windows.Forms.SendKeys]::SendWait($arg.item); Start-Sleep -Milliseconds 1200
          if ($o.FindFirst($S::Descendants, (T $CT::Text)).Current.Name -match 'Filtering: 0 of') { throw 'SKIN_NAO_INSTALADA' }
          # o nome pode ser começo de outro (ak_47_x e ak_47_x_2): tenta de baixo para cima até abrir o certo
          $items = @($o.FindAll($S::Descendants, (T $CT::TreeItem)))
          for ($i = $items.Count - 1; $i -ge 0 -and -not (IsDoc $arg.item); $i--) {
            ClickEl $items[$i]
            $null = WaitFor { IsDoc $arg.item } 4000
          }
          if (-not (IsDoc $arg.item)) { throw 'SKIN_NAO_INSTALADA' }
        }
        [ForjaWin]::Front([IntPtr]$e.Current.NativeWindowHandle); Start-Sleep -Milliseconds 400
        Inv ($e.FindFirst($S::Descendants, (NT 'Inspect' $CT::Button)))
        Out @{ doc = (Doc) }
      }
      'capture' { $f = Form; if (-not $f) { throw 'FORM_FECHADO' }; Inv ($f.FindFirst($S::Descendants, (NT 'Capture' $CT::Button))); Start-Sleep -Milliseconds 1500; Out @{} }
      'cover' {
        # Browse abre a janela de arquivos do Windows ("Choose Image"): escreve o caminho e aperta Abrir
        $f = Form; if (-not $f) { throw 'FORM_FECHADO' }; $z = [IntPtr]::Zero
        [ForjaWin]::Front([IntPtr]$f.Current.NativeWindowHandle); Start-Sleep -Milliseconds 600
        ClickEl ($f.FindFirst($S::Descendants, (NT 'Browse' $CT::Button)))
        $h = WaitFor { $w = [ForjaWin]::FindWindow('#32770', 'Choose Image'); if ($w -ne [IntPtr]::Zero) { $w } } 12000; if (-not $h) { throw 'CAPA_NAO_ESCOLHIDA' }
        Start-Sleep -Milliseconds 900
        $e = [ForjaWin]::FindWindowEx([ForjaWin]::FindWindowEx([ForjaWin]::GetDlgItem($h, 1148), $z, 'ComboBox', [NullString]::Value), $z, 'Edit', [NullString]::Value)
        if ($e -eq $z) { [ForjaWin]::Press([ForjaWin]::GetDlgItem($h, 2)); throw 'CAPA_NAO_ESCOLHIDA' }
        [ForjaWin]::Text($e, $arg.file); Start-Sleep -Milliseconds 400; [ForjaWin]::Press([ForjaWin]::GetDlgItem($h, 1))
        if (-not (WaitFor { [ForjaWin]::FindWindow('#32770', 'Choose Image') -eq [IntPtr]::Zero } 8000)) { [ForjaWin]::Press([ForjaWin]::GetDlgItem($h, 2)); throw 'CAPA_NAO_ESCOLHIDA' }
        Start-Sleep -Milliseconds 800; Out @{}
      }
      'read' { $f = Form; if (-not $f) { throw 'FORM_FECHADO' }; Out (Read-Form $f) }
      'submit' {
        $f = Form; if (-not $f) { throw 'FORM_FECHADO' }
        $m = Manager
        Inv ($f.FindFirst($S::Descendants, (NT 'Submit' $CT::Button)))
        # espera o editor empacotar e enviar: some o formulário ou aparece um aviso
        $end = [DateTime]::Now.AddMinutes(15); $msgs = @()
        while ([DateTime]::Now -lt $end) {
          Start-Sleep -Milliseconds 1000
          $msgs = Dialog-Texts $m
          $done = $msgs | Where-Object { $_ -notmatch 'Packaging|Submitting|Uploading|Retrieving|Status' }
          if ($done) { break }
          if (-not (Form) -and -not $msgs) { break }
        }
        $ok = -not ($msgs | Where-Object { $_ -match 'fail|error|erro|invalid|exceed' })
        # fecha os avisos (OK) para a lista do Workshop Manager poder atualizar
        foreach ($w in $m.FindAll($S::Descendants, (T $CT::Window))) { if ($w.Current.Name -like 'Workshop Publish*') { continue }; $b = $w.FindFirst($S::Descendants, (NT 'OK' $CT::Button)); if ($b) { try { Inv $b } catch {} } }
        Out @{ ok = [bool]$ok; messages = $msgs }
      }
      'cancel' {
        Close-Form
        Out @{}
      }
      'front' { [ForjaWin]::Front([IntPtr][Int64]$arg.hwnd); Out @{} }
      'refresh' { $m = Manager; if ($m) { Inv ($m.FindFirst($S::Descendants, (NT 'Refresh' $CT::Button))); Start-Sleep -Milliseconds 3000 }; Out @{} }
      'published' { Out @{ rows = (Published) } }
      default { [Console]::Out.WriteLine('erro comando') }
    }
  } catch { [Console]::Out.WriteLine('erro ' + $_.Exception.Message) }
}
`

const MSG: Record<string, string> = {
  EDITOR_FECHADO: 'O editor do CS2 não está aberto. Abra o editor (botão "Abrir o editor do CS2") e tente de novo.',
  MANAGER_NAO_ABRIU: 'A janela de envio do CS2 (Workshop Manager) não abriu. Clique em Publish no editor e tente de novo.',
  FORM_NAO_ABRIU: 'O formulário de envio do CS2 não abriu. No Workshop Manager, clique em New e tente de novo.',
  ARQUIVOS_DE_OUTRA: 'O formulário do CS2 abriu com os arquivos de outra skin. Feche a janela Workshop Manager no CS2 e tente de novo.',
  ARMA_NAO_MARCOU: 'Não consegui marcar a opção certa no formulário do CS2. Escolha a arma em Weapon Tags e tente de novo.',
  FORM_FECHADO: 'O formulário de envio do CS2 foi fechado. Clique em "Preencher o envio no CS2" de novo.',
  CAPA_NAO_ESCOLHIDA: 'Não consegui escolher a miniatura no formulário do CS2. Clique em Browse no formulário e escolha a foto de lado.',
  EDITOR_NAO_ABRIU: 'O editor do CS2 não abriu. Confira se a Steam está aberta e tente de novo.',
  LISTA_NAO_CARREGOU: 'A lista de skins do editor do CS2 não carregou. Espere o editor terminar de abrir e tente de novo.'
}

function friendly(err: string, item?: string): string {
  if (err === 'SKIN_NAO_INSTALADA') return `A skin "${item}" não está no editor do CS2. No passo 5, clique em "Instalar no editor do CS2", feche o CS2 e tente de novo.`
  if (err.startsWith('DOC_ERRADO')) {
    const doc = err.slice('DOC_ERRADO'.length).trim()
    const open = doc ? doc.split(/[\\/]/).pop()?.replace(/\.econitem$/, '') : null
    return open
      ? `No editor do CS2 está aberta a skin "${open}". Clique em "${item}" na lista da esquerda do editor e tente de novo.`
      : `Nenhuma skin aberta no editor do CS2. Clique em "${item}" na lista da esquerda do editor e tente de novo.`
  }
  return MSG[err] ?? err
}

/** Liga o PowerShell que conversa com as janelas do CS2. */
export async function startWorkshopUi(): Promise<WorkshopUi> {
  const ps: ChildProcessWithoutNullStreams = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '-'], { windowsHide: true })
  let buf = ''
  const queue: ((l: string) => void)[] = []
  ps.stdout.setEncoding('utf8')
  ps.stdout.on('data', (d: string) => {
    buf += d
    let i: number
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim()
      buf = buf.slice(i + 1)
      if (line) queue.shift()?.(line)
    }
  })
  const ready = new Promise<string>((r) => queue.push(r))
  ps.stdin.write(SCRIPT + '\n')
  const first = await Promise.race([ready, new Promise<string>((r) => setTimeout(() => r('timeout'), 30000))])
  if (first !== 'pronto') {
    ps.kill()
    throw new Error('Não consegui conversar com as janelas do CS2 (PowerShell).')
  }
  let item: string | undefined
  const cmd = <T>(name: string, arg?: unknown, timeoutMs = 120000): Promise<T> =>
    new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('O CS2 demorou demais para responder.')), timeoutMs)
      queue.push((l) => {
        clearTimeout(t)
        if (l.startsWith('ok ')) resolve(JSON.parse(l.slice(3)) as T)
        else if (l === 'ok') resolve({} as T)
        else reject(new Error(friendly(l.replace(/^erro\s*/, ''), item)))
      })
      ps.stdin.write(arg === undefined ? `${name}\n` : `${name} ${Buffer.from(JSON.stringify(arg), 'utf8').toString('base64')}\n`)
    })
  const asList = <T>(x: T[] | T | null | undefined): T[] => (Array.isArray(x) ? x : x == null ? [] : [x])
  const normalize = (f: WorkshopForm): WorkshopForm => ({ ...f, files: asList(f.files), callToArmsOptions: asList(f.callToArmsOptions) })
  return {
    state: () => cmd('state'),
    prepare: async (fill) => {
      item = fill.item
      return normalize(await cmd<WorkshopForm>('prepare', fill))
    },
    openItem: async (it) => {
      item = it
      return cmd<{ doc: string | null }>('open', { item: it }, 8 * 60000)
    },
    capture: async () => void (await cmd('capture')),
    cover: async (file) => void (await cmd('cover', { file })),
    submit: async (title) => {
      let r = await cmd<{ ok: boolean; messages: string[] | string | null }>('submit', undefined, 16 * 60000)
      let messages = asList(r.messages)
      // "Error Code 2" é falha passageira da Steam: o formulário continua aberto, tenta mais uma vez
      if (!r.ok && messages.some((m) => /Error Code 2/.test(m)) && (await cmd<{ form: boolean }>('state')).form) {
        await new Promise((res) => setTimeout(res, 5000))
        r = await cmd<{ ok: boolean; messages: string[] | string | null }>('submit', undefined, 16 * 60000)
        messages = [...messages.map((m) => `1ª tentativa: ${m}`), ...asList(r.messages)]
      }
      let id: string | null = null
      if (r.ok) {
        for (let i = 0; i < 4 && !id; i++) {
          await cmd('refresh')
          const rows = asList((await cmd<{ rows: { id: string; title: string }[] | { id: string; title: string } | null }>('published')).rows)
          id = rows.find((x) => x.title === title)?.id ?? null
        }
      }
      return { ok: r.ok, messages, id }
    },
    cancel: async () => void (await cmd('cancel')),
    front: async (hwnd) => void (await cmd('front', { hwnd: String(hwnd) })),
    published: async () => asList((await cmd<{ rows: { id: string; title: string }[] | null }>('published')).rows),
    stop: () => {
      try {
        ps.stdin.end()
      } catch {
        // já fechado
      }
      setTimeout(() => ps.kill(), 500)
    }
  }
}

/** Versão de teste: guarda o formulário na memória, sem CS2. */
export function fakeWorkshopUi(state: { doc: string; nextId: string }): WorkshopUi {
  let form: WorkshopForm | null = null
  return {
    state: async () => ({ editor: true, doc: state.doc, manager: !!form, form: !!form }),
    prepare: async (fill) => {
      if (!state.doc.endsWith(`/${fill.item}.econitem`)) throw new Error(friendly(`DOC_ERRADO ${state.doc}`, fill.item))
      const dir = state.doc.replace(/\/[^/]+$/, '')
      form = {
        doc: state.doc,
        title: fill.title,
        description: fill.description,
        visibility: fill.visibility,
        weapon: fill.weapon,
        callToArms: fill.callToArms ?? 'No Enlistment',
        callToArmsOptions: ['No Enlistment', 'Enlist for Fairy Tales'],
        files: [state.doc, `${dir}/workshop/${fill.item}.tga`],
        size: '40.01 MB'
      }
      return form
    },
    openItem: async (it) => {
      if (!state.doc.endsWith(`/${it}.econitem`)) throw new Error(friendly(`DOC_ERRADO ${state.doc}`, it))
      return { doc: state.doc }
    },
    capture: async () => undefined,
    cover: async () => undefined,
    submit: async () => {
      if (!form) throw new Error(MSG.FORM_FECHADO)
      form = null
      return { ok: true, messages: ['Success | Your item has been submitted.'], id: state.nextId }
    },
    cancel: async () => {
      form = null
    },
    published: async () => [],
    front: async () => undefined,
    stop: () => undefined
  }
}
