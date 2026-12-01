import React from 'react';

interface RulesPageProps {
  onBack: () => void;
}

const sections = [
  {
    title: '1. O Sorteio',
    text: 'O sorteio será realizado com base no resultado do primeiro prêmio da Loteria Federal, na data informada na descrição da rifa. As vendas são encerradas antes da divulgação do resultado. Usamos os últimos dígitos do bilhete conforme o tamanho da rifa: rifa de 100 cotas, os 2 últimos; de 1.000 cotas, os 3 últimos; de 10.000, os 4 últimos; de 100.000, os 5 dígitos. Se esses dígitos forem todos zero, vale o último número da rifa (ex.: "00000" corresponde a 100000). Exemplo: bilhete "54321" em uma rifa de 100 cotas → número 021. Só concorrem números pagos. A origem do resultado e o horário em que as vendas foram encerradas ficam publicados na página de Resultados.',
  },
  {
    title: '2. Participação e Pagamento',
    text: 'Os números são sorteados automaticamente entre os disponíveis no momento do pedido. A participação é confirmada apenas após o pagamento via Pix, dentro do prazo mostrado na tela de pagamento. Sem pagamento no prazo, a reserva é cancelada automaticamente e os números voltam a ficar disponíveis. Enquanto o Pix não for pago e as vendas estiverem abertas, você pode trocar um número reservado por outro disponível. Pagamentos devolvidos (estorno) cancelam os números correspondentes.',
  },
  {
    title: '3. Entrega do Prêmio',
    text: 'O prêmio será entregue ao ganhador sem custos de frete para todo o território nacional. Entraremos em contato através do e-mail e telefone cadastrados para combinar os detalhes da entrega. O prêmio é intransferível e não pode ser convertido em dinheiro.',
  },
  {
    title: '4. Política de Privacidade',
    text: 'Seus dados cadastrais (nome, e-mail, telefone) são utilizados exclusivamente para a gestão desta rifa e para contato com o ganhador. Não compartilhamos suas informações com terceiros.',
  },
];

const RulesPage: React.FC<RulesPageProps> = ({ onBack }) => {
  return (
    <div className="bg-white border border-gray-200 rounded-2xl shadow-xl p-8 md:p-12 w-full max-w-2xl mx-auto animate-fade-in mt-10">
      <button type="button" onClick={onBack} className="text-emerald-700 hover:text-emerald-800 font-medium mb-6">&larr; Voltar para a rifa</button>
      <div className="text-left text-gray-600 space-y-4">
        <h1 className="text-3xl font-extrabold text-gray-900 mb-6 text-center">Regulamento da Rifa</h1>
        {sections.map((s) => (
          <section key={s.title} className="space-y-1">
            <h2 className="text-xl font-semibold text-emerald-700">{s.title}</h2>
            <p>{s.text}</p>
          </section>
        ))}
        <p className="pt-4 text-center text-gray-500">
          Ao participar, você declara que leu e concorda com todos os termos deste regulamento. Boa sorte!
        </p>
      </div>
    </div>
  );
};

export default RulesPage;
