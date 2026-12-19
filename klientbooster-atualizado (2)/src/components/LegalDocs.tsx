import type { Lang } from '../types/klientboost';
import { t } from '../lib/i18n';
import { KbLogo, Modal } from './SharedUi';

export type LegalDocType = 'privacy' | 'terms';

interface LegalSection {
  heading: string;
  paragraphs: string[];
  bullets?: string[];
}

const PRIVACY_PT: LegalSection[] = [
  {
    heading: '1. Dados que recolhemos',
    paragraphs: [
      'Ao criar e utilizar uma conta na KlientBoost, recolhemos apenas as informações necessárias para operar a plataforma com segurança, auditar tarefas reais e manter um registo contabilístico exato em USDT:',
    ],
    bullets: [
      'Identificação e contacto: nome completo, número de telefone, endereço de e-mail, identificador único de conta (ex.: KB004524) e identificador da conta Google quando inicia sessão com Google.',
      'Dados de carteira e pagamentos: endereço USDT configurado para levantamentos (redes USDT-BEP20 ou USDT-POL Polygon), ID de Transação submetido nos carregamentos e valores declarados.',
      'Comprovativos e auditoria: capturas de ecrã enviadas como prova de pagamento ou de conclusão de tarefas, a respetiva assinatura criptográfica SHA-256 (para impedir duplicações) e registos de hora de abertura de links.',
      'Segurança de conta: a sua Senha de Fundos de 6 dígitos é armazenada exclusivamente sob a forma de hash criptográfico seguro (bcrypt); a KlientBoost nunca guarda a senha em texto simples nem solicita chaves privadas ou frases-semente da sua carteira cripto.',
      'Programa de convites e registo técnico: código de convite utilizado, relação de afiliação até 3 níveis, preferência de idioma (PT/EN), mensagens de apoio ao cliente, endereço IP e logs de auditoria administrativa.',
    ],
  },
  {
    heading: '2. Como utilizamos os seus dados',
    paragraphs: ['Os seus dados são tratados exclusivamente para as seguintes finalidades legítimas:'],
    bullets: [
      'Verificar a sua identidade, prevenir contas duplicadas e assegurar a unicidade de cada número de telefone e e-mail.',
      'Executar a auditoria manual de carregamentos, levantamentos e tarefas diárias reais realizadas pelos utilizadores.',
      'Detetar e bloquear tentativas de fraude, reutilização de capturas de ecrã (via SHA-256), reutilização de IDs de Transação e submissões automatizadas.',
      'Calcular saldos (Saldo Disponível para Saque, Saldo Recarga VIP / Depósito de Segurança de Trabalho e saldo bloqueado do VIP Interno), taxas de levantamento (5%) e recompensas de convite em cêntimos exatos.',
      'Enviar notificações operacionais no site e responder a pedidos no chat de Apoio ao Cliente.',
    ],
  },
  {
    heading: '3. Base legal do tratamento',
    paragraphs: [
      'Tratamos os seus dados com base na execução do contrato de utilização da plataforma que aceita ao registar-se, no cumprimento de obrigações legais e de prevenção de fraude, e no nosso interesse legítimo em manter a integridade contabilística e a segurança da KlientBoost.',
    ],
  },
  {
    heading: '4. Armazenamento e segurança',
    paragraphs: [
      'Os dados são armazenados em infraestrutura protegida por regras de acesso rigorosas na base de dados (Firebase Firestore), com separação entre contas de utilizador e administradores autorizados, autenticação verificada e cabeçalhos de segurança HTTP.',
      'As capturas de ecrã carregadas são servidas com restrição de cache privada e nunca vendemos, alugamos ou partilhamos dados pessoais com corretores de dados ou redes de publicidade. Nenhuma transmissão eletrónica é totalmente isenta de risco; mantenha sempre a sua conta Google, palavra-passe de login e Senha de Fundos de 6 dígitos confidenciais.',
    ],
  },
  {
    heading: '5. Retenção e livro-razão imutável',
    paragraphs: [
      'Os dados de perfil são mantidos enquanto a conta permanecer ativa. Os registos financeiros (livro-razão de transações, pedidos de carregamento, pedidos de levantamento e logs de auditoria administrativa) são imutáveis e podem ser conservados após o encerramento da conta pelo período necessário para prevenção de fraude, resolução de disputas e rastreabilidade contabilística.',
    ],
  },
  {
    heading: '6. Serviços de terceiros',
    paragraphs: [
      'Para operar o site, dependemos de serviços técnicos e ligações externas essenciais:',
    ],
    bullets: [
      'Firebase Authentication e Cloud Firestore (Google) para autenticação segura, armazenamento de dados e sincronização em tempo real.',
      'Plataformas sociais externas (TikTok, Facebook, YouTube e Instagram) quando abre links de tarefas oficiais. O tratamento de dados nesses sites rege-se pelas respetivas políticas de privacidade.',
      'Exploradores públicos de blockchain (BscScan e Polygonscan) utilizados pelos administradores para conferir IDs de Transação em redes públicas.',
    ],
  },
  {
    heading: '7. Os seus direitos e elegibilidade (18+)',
    paragraphs: [
      'Pode consultar e atualizar o seu nome, avatar, idioma preferido e endereço USDT diretamente no seu perfil. Para solicitar correção de outros dados, exportação de informações da conta ou pedido de eliminação/encerramento de conta, contacte-nos através do chat de Apoio ao Cliente no site.',
      'A KlientBoost destina-se exclusivamente a utilizadores com idade igual ou superior a 18 anos. Não recolhemos intencionalmente dados de menores.',
    ],
  },
  {
    heading: '8. Alterações a esta política',
    paragraphs: [
      'Podemos atualizar esta Política de Privacidade periodicamente para refletir melhorias operacionais, alterações técnicas ou requisitos legais. A data de entrada em vigor no topo desta página será sempre atualizada quando houver alterações relevantes.',
    ],
  },
];

const PRIVACY_EN: LegalSection[] = [
  {
    heading: '1. Data We Collect',
    paragraphs: [
      'When you create and use a KlientBoost account, we collect only the information required to operate the platform securely, audit real tasks, and maintain an exact-cent USDT ledger:',
    ],
    bullets: [
      'Identity and contact details: full name, phone number, email address, unique account code (e.g., KB004524), and Google account identifier when signing in with Google.',
      'Wallet and payment records: your saved USDT withdrawal address (USDT-BEP20 or USDT-POL Polygon networks), submitted recharge Transaction IDs, and declared transfer amounts.',
      'Verification proofs and audit data: proof screenshots uploaded for deposits or completed tasks, their cryptographic SHA-256 hash (to prevent duplicate reuse), and link-open timestamps.',
      'Account security: your 6-digit Fund Password is stored solely as a salted cryptographic hash (bcrypt). KlientBoost never stores it in plain text and never asks for your wallet private keys or seed phrases.',
      'Referrals and technical records: invitation codes used, 3-level referral hierarchy, language preference (PT/EN), customer support chat messages, IP address, and administrative audit logs.',
    ],
  },
  {
    heading: '2. How We Use Your Data',
    paragraphs: ['We process your information strictly for the following operational purposes:'],
    bullets: [
      'Verify identity, prevent duplicate accounts, and enforce uniqueness of phone numbers and verified emails.',
      'Perform manual administrator audits of recharges, withdrawals, and genuine daily tasks.',
      'Detect and block fraud, reused screenshots (via SHA-256), duplicate Transaction IDs, and automated submissions.',
      'Calculate balances (Withdrawable Balance, VIP Recharge / Work Security Deposit, and locked Intern VIP balance), withdrawal fees (5%), and invitation rewards in exact integer cents.',
      'Deliver operational notifications on the website and respond to inquiries inside Customer Service chat.',
    ],
  },
  {
    heading: '3. Legal Basis for Processing',
    paragraphs: [
      'We process your personal data to perform the platform agreement you accept upon registering, to comply with legal and anti-fraud obligations, and for our legitimate interest in preserving KlientBoost accounting integrity and security.',
    ],
  },
  {
    heading: '4. Storage and Security',
    paragraphs: [
      'Records are hosted in infrastructure protected by strict database security rules (Firebase Firestore), role separation between standard users and authorized administrators, verified authentication, and HTTP security headers.',
      'Uploaded proof images are served with private cache controls, and we never sell, rent, or broker personal data to third-party advertisers. Because no online system is entirely risk-free, please keep your Google account, login password, and 6-digit Fund Password strictly confidential.',
    ],
  },
  {
    heading: '5. Retention and Immutable Ledger',
    paragraphs: [
      'Profile details are retained while your account remains active. Financial ledger entries (transactions, recharge requests, withdrawal requests, and administrative audit logs) are append-only/immutable and may be retained after account closure as needed for fraud prevention, dispute resolution, and accounting traceability.',
    ],
  },
  {
    heading: '6. Third-Party Services',
    paragraphs: ['Operating the platform relies on specific infrastructure providers and external links:'],
    bullets: [
      'Firebase Authentication and Cloud Firestore (Google) for secure sign-in, database storage, and real-time updates.',
      'External social platforms (TikTok, Facebook, YouTube, and Instagram) when you open official task links. Their respective privacy policies govern your activity on those sites.',
      'Public blockchain explorers (BscScan and Polygonscan) used by administrators to inspect submitted Transaction IDs on public networks.',
    ],
  },
  {
    heading: '7. Your Rights and Eligibility (18+)',
    paragraphs: [
      'You may view and update your display name, avatar, preferred language, and USDT withdrawal address inside your profile. To request access, correction of other records, or account closure/deletion, reach out through Customer Service chat on the website.',
      'KlientBoost is strictly intended for individuals aged 18 or older. We do not knowingly collect personal data from minors.',
    ],
  },
  {
    heading: '8. Policy Updates',
    paragraphs: [
      'We may revise this Privacy Policy from time to time to reflect operational, technical, or legal changes. The effective date shown at the top of this document will be updated whenever material changes take effect.',
    ],
  },
];

const TERMS_PT: LegalSection[] = [
  {
    heading: '1. Elegibilidade e conta única',
    paragraphs: [
      'Ao registar-se ou utilizar a KlientBoost, confirma que tem pelo menos 18 anos de idade e capacidade legal para aceitar estes Termos de Uso.',
      'É permitida apenas uma (1) conta por pessoa e por número de telefone. O acesso requer um endereço de e-mail verificado (via login com Google ou e-mail confirmado). É proibido partilhar, vender, ceder ou criar múltiplas contas para obter benefícios indevidos.',
    ],
  },
  {
    heading: '2. Âmbito do serviço e tarefas reais',
    paragraphs: [
      'A KlientBoost disponibiliza tarefas reais de descoberta de criadores e páginas oficiais — especificamente assistir a vídeos, visitar páginas ou seguir canais oficiais em TikTok, Facebook, YouTube e Instagram. São estritamente proibidos gostos falsos, bots, scripts, VPNs de manipulação ou qualquer forma de envolvimento artificial.',
      'Para submeter uma tarefa, deve abrir o link diretamente no site (momento registado pelo sistema), executar a ação real, anexar uma captura de ecrã original e atribuir uma avaliação de 1 a 5 estrelas. Todas as submissões passam por auditoria manual do administrador e cada utilizador pode submeter apenas até ao limite diário do seu plano VIP ativo.',
    ],
  },
  {
    heading: '3. Pacotes VIP e regra de VIP único ativo',
    paragraphs: [
      'Nenhum pacote VIP é ativado automaticamente após uma recarga. O utilizador escolhe e ativa manualmente o seu plano na secção Planos:',
    ],
    bullets: [
      'VIP Interno (Intern): ativação gratuita válida por 90 dias, com direito a 1 tarefa por dia no valor de USDT 0.10. Os ganhos do VIP Interno permanecem bloqueados durante os 90 dias e só podem ser liberados para saque após o término desse período.',
      'Pacotes VIP0 a VIP5: requerem o depósito de garantia conforme a tabela oficial apresentada em Planos, debitado a partir do Saldo Disponível para Saque, desbloqueando a quota diária de tarefas e o valor por tarefa correspondentes.',
      'Apenas um (1) VIP ativo por vez: enquanto mantiver um plano VIP ativo (incluindo VIP Interno dentro dos 90 dias ou VIP0–VIP5), não é possível ativar um segundo pacote VIP em simultâneo.',
    ],
  },
  {
    heading: '4. Dois saldos e retenção do depósito VIP',
    paragraphs: [
      'A sua carteira KlientBoost separa os fundos em dois saldos principais (além do saldo bloqueado do VIP Interno quando aplicável):',
    ],
    bullets: [
      'Saldo Disponível para Saque: onde entram os carregamentos aprovados, os ganhos de tarefas aprovadas (planos VIP0–VIP5), recompensas de convite e ganhos liberados do VIP Interno após 90 dias.',
      'Saldo Recarga VIP / Depósito de Segurança de Trabalho: guarda o valor do depósito de garantia retido quando ativa um pacote VIP0–VIP5 (não disponível para levantamento).',
      'Retenção exata na ativação VIP: ao ativar um pacote VIP pago, apenas o valor do depósito de garantia desse plano sai do Saldo Disponível para Saque e fica retido em Saldo Recarga VIP / Depósito de Segurança de Trabalho. Qualquer saldo excedente permanece disponível para saque. O VIP Interno gratuito não retém saldo (USDT 0.00).',
    ],
  },
  {
    heading: '5. Carregamentos e levantamentos em USDT',
    paragraphs: ['Todas as operações financeiras seguem verificação manual rigorosa e contabilidade em cêntimos exatos:'],
    bullets: [
      'Redes suportadas: exclusivamente USDT-BEP20 (BNB Smart Chain) e USDT-POL (Polygon). A rede TRC-20 foi descontinuada e não é aceite.',
      'Sem crédito automático: após enviar USDT para o endereço oficial exibido no ecrã de Carregamento, deve submeter um ID de Transação único e uma captura de ecrã original. O crédito só ocorre após conferência manual do administrador.',
      'Levantamentos: apenas o Saldo Disponível para Saque pode ser levantado. Aplica-se uma taxa operacional de 5% sobre o valor solicitado (deduzida automaticamente no cálculo do valor líquido). É obrigatório vincular previamente a sua conta USDT (BEP20 ou POL) e confirmar com a Senha de Fundos de 6 dígitos.',
      'Irreversibilidade: transferências em blockchain são irreversíveis. A KlientBoost não se responsabiliza por perdas resultantes de envio para redes incorretas (incluindo TRC-20) ou de endereços USDT inseridos incorretamente pelo utilizador.',
    ],
  },
  {
    heading: '6. Conduta proibida e suspensão',
    paragraphs: ['Constitui violação grave destes Termos e pode levar à rejeição de pedidos ou suspensão permanente da conta:'],
    bullets: [
      'Enviar capturas de ecrã editadas, falsificadas ou reutilizadas de outras tarefas/depósitos.',
      'Fornecer IDs de Transação falsos, duplicados ou pertencentes a terceiros.',
      'Criar contas múltiplas, auto-convites ou utilizar ferramentas de automação e abuso do sistema.',
      'Tentar contornar limites diários, regras de segurança ou funcionalidades do servidor.',
    ],
  },
  {
    heading: '7. Limitação de responsabilidade e risco',
    paragraphs: [
      'A plataforma é fornecida conforme disponibilidade operacional. Podem ocorrer interrupções temporárias para manutenção, atualizações de segurança ou falhas de redes de terceiros (incluindo blockchains públicas e redes sociais externas).',
      'As projeções exibidas em simuladores ou tabelas de planos são meramente informativas e dependem da disponibilidade de tarefas e da aprovação manual em auditoria. Ativos digitais envolvem riscos operacionais e de mercado; utilize apenas montantes que compreenda e aceite gerir.',
    ],
  },
  {
    heading: '8. Alterações aos termos e contacto',
    paragraphs: [
      'A KlientBoost reserva-se o direito de atualizar estes Termos de Uso, limites operacionais ou tabelas de planos mediante atualização nesta página. A continuação da utilização após a publicação das alterações implica a sua aceitação. Em caso de dúvida, contacte o Apoio ao Cliente no site.',
    ],
  },
];

const TERMS_EN: LegalSection[] = [
  {
    heading: '1. Eligibility and Single Account',
    paragraphs: [
      'By registering for or using KlientBoost, you confirm that you are at least 18 years old and legally able to enter into these Terms of Use.',
      'Only one (1) account is permitted per person and per phone number. Access requires a verified email address (via Google sign-in or confirmed email). You may not share, sell, transfer, or create multiple accounts to claim extra benefits.',
    ],
  },
  {
    heading: '2. Scope of Service and Real Tasks',
    paragraphs: [
      'KlientBoost offers authentic creator discovery and official page tasks — specifically watching videos, visiting official sites, or following official pages on TikTok, Facebook, YouTube, and Instagram. Fake likes, bots, scripts, manipulation tools, or any form of artificial engagement are strictly prohibited.',
      'To submit a task, you must open the link directly inside the website (recorded by the system), perform the genuine action, upload an original proof screenshot, and submit a 1–5 star rating. Every submission undergoes manual administrator review, and users may submit only up to the daily quota of their active VIP plan.',
    ],
  },
  {
    heading: '3. VIP Packages and Single-Active-VIP Rule',
    paragraphs: [
      'VIP packages are never activated automatically after a recharge. You must manually choose and activate your plan inside the Plans section:',
    ],
    bullets: [
      'Intern VIP: free activation valid for 90 days, granting 1 task per day paying USDT 0.10. Intern VIP earnings stay locked during the 90-day period and may only be released for withdrawal once those 90 days complete.',
      'VIP0 through VIP5 packages: require the security deposit shown in the official Plans schedule, deducted from your Withdrawable Balance, unlocking the corresponding daily task quota and reward per task.',
      'One (1) active VIP at a time: while you hold an active VIP plan (including an active 90-day Intern VIP or VIP0–VIP5), you cannot activate a second VIP package simultaneously.',
    ],
  },
  {
    heading: '4. Dual Balances and VIP Security Deposit Lock',
    paragraphs: [
      'Your KlientBoost wallet separates funds into two primary accounts (plus the locked Intern VIP balance when applicable):',
    ],
    bullets: [
      'Withdrawable Balance: receives manually approved deposits, approved task rewards (VIP0–VIP5), invitation rewards, and released Intern VIP earnings after 90 days.',
      'VIP Recharge / Work Security Deposit: holds the security deposit locked when you activate a VIP0–VIP5 package (not withdrawable).',
      'Exact deposit lock on VIP activation: when you activate a paid VIP package, only that plan’s security deposit moves from your Withdrawable Balance into your VIP Recharge / Work Security Deposit. Any remaining balance stays available to withdraw. The free Intern VIP locks USDT 0.00.',
    ],
  },
  {
    heading: '5. USDT Recharges and Withdrawals',
    paragraphs: ['All financial requests are subject to manual review and exact integer-cent accounting:'],
    bullets: [
      'Supported networks: exclusively USDT-BEP20 (BNB Smart Chain) and USDT-POL (Polygon). The TRC-20 network has been retired and is no longer accepted.',
      'No automatic credit: after sending USDT to the official address shown on the Recharge screen, you must submit a unique Transaction ID and an original payment screenshot. Funds are credited only after manual administrator verification.',
      'Withdrawals: only the Withdrawable Balance may be withdrawn. A 5% operational fee applies to each withdrawal request (automatically deducted to calculate the net payout). You must bind a valid USDT address (BEP20 or POL) and confirm with your 6-digit Fund Password.',
      'Irreversibility: blockchain transfers are irreversible. KlientBoost is not responsible for funds lost due to transfers sent over unsupported networks (including TRC-20) or incorrect USDT addresses entered by the user.',
    ],
  },
  {
    heading: '6. Prohibited Conduct and Suspension',
    paragraphs: ['The following actions violate these Terms and may result in rejected requests or permanent account suspension:'],
    bullets: [
      'Submitting altered, fabricated, or reused screenshots across tasks or deposits.',
      'Providing false, duplicate, or third-party Transaction IDs.',
      'Creating multiple accounts, self-referrals, or using automation tools to abuse the platform.',
      'Attempting to bypass daily quotas, database security rules, or server validations.',
    ],
  },
  {
    heading: '7. Limitation of Liability and Risk',
    paragraphs: [
      'The platform is provided on an "as available" basis. Temporary interruptions may occur for maintenance, security updates, or third-party network outages (including public blockchains and external social networks).',
      'Figures shown in calculators or plan tables are informational and depend on task availability and manual audit approval. Digital assets carry operational and market risks; participate only with amounts you understand and choose to manage.',
    ],
  },
  {
    heading: '8. Updates and Contact',
    paragraphs: [
      'KlientBoost may update these Terms of Use, operational limits, or plan schedules by publishing a revised version on this page. Continued use of the platform after changes are posted constitutes acceptance. For questions, contact Customer Service on the website.',
    ],
  },
];

export function LegalDocumentContent({ docType, lang }: { docType: LegalDocType; lang: Lang }) {
  const sections =
    docType === 'privacy'
      ? lang === 'pt'
        ? PRIVACY_PT
        : PRIVACY_EN
      : lang === 'pt'
      ? TERMS_PT
      : TERMS_EN;
  const effectiveLabel =
    lang === 'pt' ? 'Em vigor desde 17/12/2026' : 'Effective December 17, 2026';

  return (
    <div className="space-y-5 text-sm text-[#9AA3B5] leading-relaxed">
      <div className="flex items-center justify-between gap-3 pb-4 border-b border-[#242A38] flex-wrap">
        <KbLogo size="sm" />
        <span className="text-xs font-mono text-[#7C869B] tabular-nums">{effectiveLabel}</span>
      </div>

      {sections.map((sec) => (
        <section key={sec.heading} className="space-y-2">
          <h3 className="text-sm sm:text-base font-display font-bold text-[#F2F4F8] tracking-tight">
            {sec.heading}
          </h3>
          {sec.paragraphs.map((p, idx) => (
            <p key={idx}>{p}</p>
          ))}
          {sec.bullets && (
            <ul className="list-disc pl-5 space-y-1.5 text-[#9AA3B5]">
              {sec.bullets.map((b, idx) => (
                <li key={idx}>{b}</li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}

export function LegalModal({
  docType,
  lang,
  onClose,
}: {
  docType: LegalDocType | null;
  lang: Lang;
  onClose: () => void;
}) {
  if (!docType) return null;
  const title = docType === 'privacy' ? t(lang, 'privacyPolicy') : t(lang, 'termsOfUse');
  return (
    <Modal open onClose={onClose} title={title} maxWidth="max-w-2xl" zClass="z-50">
      <LegalDocumentContent docType={docType} lang={lang} />
    </Modal>
  );
}

export function LegalFooterLinks({
  lang,
  onOpen,
  className = '',
}: {
  lang: Lang;
  onOpen: (docType: LegalDocType) => void;
  className?: string;
}) {
  return (
    <div className={`flex items-center justify-center flex-wrap gap-x-2.5 gap-y-1 text-xs text-[#7C869B] ${className}`}>
      <button
        type="button"
        onClick={() => onOpen('privacy')}
        className="hover:text-[#F2F4F8] transition-colors cursor-pointer"
      >
        {t(lang, 'privacyPolicy')}
      </button>
      <span aria-hidden="true">·</span>
      <button
        type="button"
        onClick={() => onOpen('terms')}
        className="hover:text-[#F2F4F8] transition-colors cursor-pointer"
      >
        {t(lang, 'termsOfUse')}
      </button>
    </div>
  );
}
