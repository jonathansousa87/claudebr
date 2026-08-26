import { useState } from 'react'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { NumberTicker, formatTokensCompact, formatUsdTicker } from '@/components/product/NumberTicker'
import { AnimatedBeam, AnimatedBorder, DotMatrixLoader } from '@/components/product/effects'
import { ParticipantCard, RoundSeparator, StatusBand } from '@/components/product/ParticipantCard'
import { Toaster } from '@/components/ui/sonner'
import { toast } from 'sonner'

/**
 * Galeria de componentes (U1) — rota só de desenvolvimento (`/galeria`).
 * Cada componente que o produto vai usar, vestido com os tokens do projeto e
 * em todos os seus estados. As três decisões que restam fecham aqui, olhando:
 * quanta luminosidade a borda carrega antes de virar neon; quão curto é o
 * movimento padrão e onde ele não existe; qual face carrega número.
 */
export function Gallery() {
  const [selectOpen, setSelectOpen] = useState(false)
  const [commandOpen, setCommandOpen] = useState(false)
  const [decisionText, setDecisionText] = useState('')

  return (
    <div className="gallery">
      <h1>Galeria de componentes</h1>
      <p className="gallery-subtitle">
        Referência viva do front do Consenso. Toda tela compõe a partir daqui.
      </p>

      {/* Botão */}
      <section className="gallery-section">
        <h2>Botão</h2>
        <div className="gallery-row">
          <button className="gallery-demo-button">Padrão</button>
          <button className="gallery-demo-button primary">Primário</button>
          <button className="gallery-demo-button danger">Perigo</button>
          <button className="gallery-demo-button" disabled>
            Desabilitado
          </button>
          <Button disabled>
            <span className="dotmatrix dotmatrix-claude" aria-hidden="true" style={{ color: 'currentColor' }}>
              {[0, 1, 2].map(index => (
                <span key={index} className="dotmatrix-dot" style={{ animationDelay: `${index * 120}ms` }} />
              ))}
            </span>
            Carregando
          </Button>
        </div>
        <p className="gallery-note">Carregando usa o loader da própria família — nunca um spinner genérico.</p>
      </section>

      {/* Select e Command */}
      <section className="gallery-section">
        <h2>Select e Command (⌘K)</h2>
        <div className="gallery-row">
          <Select defaultValue="opus">
            <SelectTrigger aria-label="Seletor fechado">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectLabel>Assinatura Anthropic</SelectLabel>
                <SelectItem value="opus">Opus</SelectItem>
                <SelectItem value="sonnet">Sonnet</SelectItem>
              </SelectGroup>
              <SelectSeparator />
              <SelectGroup>
                <SelectLabel>Codex</SelectLabel>
                <SelectItem value="gpt-5">GPT-5 · padrão</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>

          <button className="gallery-demo-button" onClick={() => setSelectOpen(true)}>
            Abrir select
          </button>
          {selectOpen && (
            // Estado "aberto", controlado, para inspeção na galeria.
            <Dialog open onOpenChange={setSelectOpen}>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Select aberto · com grupos e indisponível</DialogTitle>
                  <DialogDescription>Grupo vazio só aparece quando indisponível — é o que explica por quê.</DialogDescription>
                </DialogHeader>
                <Select defaultValue="gpt-5">
                  <SelectTrigger aria-label="Seletor aberto">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectLabel>Assinatura Anthropic</SelectLabel>
                      <SelectItem value="opus">Opus</SelectItem>
                      <SelectItem value="sonnet">Sonnet</SelectItem>
                    </SelectGroup>
                    <SelectGroup>
                      <SelectLabel>OmniRoute — indisponível (sem configuração)</SelectLabel>
                    </SelectGroup>
                    <SelectGroup>
                      <SelectLabel>Codex</SelectLabel>
                      <SelectItem value="gpt-5">GPT-5 · padrão</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </DialogContent>
            </Dialog>
          )}

          <Command shouldFilter={false} className="command-inline">
            <CommandInput placeholder="Filtrando…" value="grafo" />
            <CommandList>
              <CommandEmpty>Nenhum comando encontrado.</CommandEmpty>
            </CommandList>
          </Command>

          <button className="gallery-demo-button" onClick={() => setCommandOpen(true)}>
            Abrir ⌘K
          </button>
          <CommandDialog open={commandOpen} onOpenChange={setCommandOpen}>
            <CommandInput placeholder="Digite um comando ou pesquise…" />
            <CommandList>
              <CommandEmpty>Nada encontrado.</CommandEmpty>
              <CommandGroup heading="Sugestões">
                <CommandItem>/planejar</CommandItem>
                <CommandItem>/implementar</CommandItem>
                <CommandItem>/revisar</CommandItem>
              </CommandGroup>
            </CommandList>
          </CommandDialog>
        </div>
      </section>

      {/* Diálogo e faixa de decisão */}
      <section className="gallery-section">
        <h2>Diálogo e faixa de decisão</h2>
        <div className="gallery-row">
          <Dialog>
            <DialogTrigger asChild>
              <button className="gallery-demo-button">Uma ação</button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Instalar Impeccable</DialogTitle>
                <DialogDescription>Adiciona orientação de design ao Claude Code e ao Codex neste projeto.</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <button className="gallery-demo-button primary">Instalar</button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          <Dialog>
            <DialogTrigger asChild>
              <button className="gallery-demo-button">Três ações</button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Fim do Planejamento</DialogTitle>
                <DialogDescription>O plano está pronto. Decidir aqui é decidir gasto.</DialogDescription>
              </DialogHeader>
              <div className="status-band status-band-warning" role="status">
                <span aria-hidden="true">◇</span>
                Custo acumulado do turno: <strong className="ticker-figure" style={{ fontSize: 14 }}>US$ 0,42</strong>
              </div>
              <DialogFooter>
                <button className="gallery-demo-button danger">Redirecionar</button>
                <button className="gallery-demo-button">Corrigir</button>
                <button className="gallery-demo-button primary">Aprovar</button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          <Dialog>
            <DialogTrigger asChild>
              <button className="gallery-demo-button">Texto obrigatório</button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Redirecionar o debate</DialogTitle>
                <DialogDescription>Diga ao debate para onde ir. O texto vai junto com a decisão.</DialogDescription>
              </DialogHeader>
              <label className="field-label" htmlFor="gallery-decision-text">
                Sua correção
              </label>
              <input
                id="gallery-decision-text"
                type="text"
                value={decisionText}
                onChange={event => setDecisionText(event.target.value)}
                style={{
                  width: '100%',
                  height: 34,
                  padding: '0 10px',
                  background: 'var(--bg-surface)',
                  border: '1px solid var(--line-strong)',
                  borderRadius: 'var(--radius-md)',
                  color: 'var(--text-primary)',
                }}
              />
              <DialogFooter>
                <button className="gallery-demo-button" disabled={decisionText.trim().length === 0}>
                  Enviar
                </button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </section>

      {/* Abas */}
      <section className="gallery-section">
        <h2>Abas</h2>
        <Tabs defaultValue="a">
          <TabsList>
            <TabsTrigger value="a">Orquestração</TabsTrigger>
            <TabsTrigger value="b">Atividade</TabsTrigger>
          </TabsList>
          <TabsContent value="a">Duas abas.</TabsContent>
          <TabsContent value="b">Conteúdo da segunda.</TabsContent>
        </Tabs>
        <div style={{ height: 10 }} />
        <Tabs defaultValue="one">
          <TabsList>
            <TabsTrigger value="one">Arquivos</TabsTrigger>
            <TabsTrigger value="two">Histórico</TabsTrigger>
            <TabsTrigger value="three">Rascunho</TabsTrigger>
            <TabsTrigger value="four" disabled>
              Bloqueada
            </TabsTrigger>
          </TabsList>
          <TabsContent value="one">Quatro abas, uma desabilitada.</TabsContent>
          <TabsContent value="two">—</TabsContent>
          <TabsContent value="three">—</TabsContent>
          <TabsContent value="four">—</TabsContent>
        </Tabs>
      </section>

      {/* Cartão de participante */}
      <section className="gallery-section">
        <h2>Cartão de participante</h2>
        <div className="gallery-row" style={{ alignItems: 'stretch' }}>
          <ParticipantCard label="GLM 5.3" runtime="codex" access="repo" state="queued" />
          <AnimatedBorder active>
            <ParticipantCard label="Opus 5" runtime="claude" access="repo" state="running" />
          </AnimatedBorder>
          <ParticipantCard label="SOL" runtime="claude" access="opinion" state="done" verdict="agreed" />
          <ParticipantCard label="Codex" runtime="codex" access="repo" state="done" verdict="objected" evidence={3} />
        </div>
        <p className="gallery-note">
          A borda animada existe num evento só: `participant_status` vira `running`. Loader some quando vira `done`.
        </p>
      </section>

      {/* Animated Beam */}
      <section className="gallery-section">
        <h2>Animated Beam</h2>
        <div className="orchestration-list gallery-beam-demo">
          <AnimatedBeam active source="Cérebro" target="GLM 5.3" runtime="codex" targetIndex={1} />
          <ParticipantCard label="Cérebro" runtime="claude" access="opinion" state="done" verdict="agreed" />
          <ParticipantCard label="GLM 5.3" runtime="codex" access="repo" state="running" />
        </div>
        <p className="gallery-note">A luz percorre o caminho enquanto o participante está em execução.</p>
      </section>

      {/* Sonner */}
      <section className="gallery-section">
        <h2>Sonner</h2>
        <div className="gallery-row">
          <button
            className="gallery-demo-button"
            type="button"
            onClick={() => toast.warning('A conexão foi interrompida.')}
          >
            Mostrar aviso
          </button>
          <button
            className="gallery-demo-button danger"
            type="button"
            onClick={() => toast.error('O turno falhou.')}
          >
            Mostrar erro
          </button>
          <button
            className="gallery-demo-button"
            type="button"
            onClick={() => toast.info('Transferindo para OmniRoute…')}
          >
            Mostrar informação
          </button>
        </div>
        <p className="gallery-note">Avisos transitórios saem da conversa e aparecem sem interromper o fluxo.</p>
        <Toaster position="bottom-right" />
      </section>

      {/* Loader dotmatrix */}
      <section className="gallery-section">
        <h2>Loader dotmatrix — cinco cores semânticas</h2>
        <div className="gallery-row">
          <DotMatrixLoader color="claude" />
          <DotMatrixLoader color="codex" />
          <DotMatrixLoader color="consensus" />
          <DotMatrixLoader color="warning" />
          <DotMatrixLoader color="danger" />
        </div>
      </section>

      {/* Number Ticker */}
      <section className="gallery-section">
        <h2>Number Ticker</h2>
        <div className="gallery-row">
          <div>
            <div className="ticker-figure">
              <NumberTicker value={0.42} format={formatUsdTicker} />
            </div>
            <small className="gallery-note">Custo ao vivo — sobe quando `usage` chega</small>
          </div>
          <div>
            <div className="ticker-figure">
              <NumberTicker value={18400} format={formatTokensCompact} />
            </div>
            <small className="gallery-note">Janela de contexto</small>
          </div>
        </div>
      </section>

      {/* Borda animada */}
      <section className="gallery-section">
        <h2>Borda animada — ligada e desligada, lado a lado</h2>
        <div className="gallery-row" style={{ alignItems: 'stretch' }}>
          <AnimatedBorder active>
            <div style={{ padding: 18, fontSize: 13 }}>Em execução</div>
          </AnimatedBorder>
          <AnimatedBorder active={false}>
            <div style={{ padding: 18, fontSize: 13 }}>Parado</div>
          </AnimatedBorder>
        </div>
      </section>

      {/* Separador de rodada */}
      <section className="gallery-section">
        <h2>Separador de rodada</h2>
        <RoundSeparator round={1} participants={[{ label: 'GLM 5.3', role: 'Lê o código' }, { label: 'SOL', role: 'Opina' }]} />
        <RoundSeparator round={10} participants={[{ label: 'Opus 5', role: 'Sintetizando' }]} />
      </section>

      {/* Faixa de estado do sistema */}
      <section className="gallery-section">
        <h2>Faixa de estado do sistema</h2>
        <div style={{ display: 'grid', gap: 8 }}>
          <StatusBand variant="warning" message="A prova do plano não pôde ser executada." />
          <StatusBand variant="limit" message="Teto configurado atingido na rodada 4." />
          <StatusBand variant="error" message="Não foi possível conversar com o Claude." />
          <StatusBand variant="impasse" message="Sem consenso após 6 rodadas." />
        </div>
      </section>

      {/* Fundo circuito — estado vazio */}
      <section className="gallery-section">
        <h2>Fundo circuito — estado vazio do contexto</h2>
        <div className="circuit-bg">Nenhum contexto registrado nesta conversa ainda.</div>
      </section>
    </div>
  )
}
