const express = require("express");
const fs = require("fs");
const path = require("path");
const cors = require("cors");

const app = express();

app.use(express.json());
app.use(cors());

app.use(express.static(path.join(__dirname, "../frontend")));

const DB_FILE = process.env.DB_FILE || path.join(__dirname, "../backend/db.json");

function readDB() {
  if (!fs.existsSync(DB_FILE)) {
    return {
      usuarios: [],
      pacientes: [],
      triagens: [],
      consultas: [],
      internacoes: []
    };
  }

  return JSON.parse(fs.readFileSync(DB_FILE));
}

function writeDB(data) {
  fs.writeFileSync(DB_FILE, JSON.stringify(data, null, 2));
}

function normalizarNome(nome) {
  return typeof nome === "string" ? nome.trim().toLocaleLowerCase("pt-BR") : "";
}

function localizarPaciente(db, registro, apenasAguardandoTriagem = false) {
  const pacientes = Array.isArray(db.pacientes) ? db.pacientes : [];

  if (registro.pacienteId !== undefined && registro.pacienteId !== null) {
    return pacientes.find(paciente => String(paciente.id) === String(registro.pacienteId)) || null;
  }

  const nome = normalizarNome(registro.nome);
  if (!nome) return null;

  const correspondencias = pacientes.filter(paciente =>
    normalizarNome(paciente.nome) === nome &&
    (!apenasAguardandoTriagem || paciente.status === "triagem")
  );
  return correspondencias.length === 1 ? correspondencias[0] : null;
}

function removerPacienteRelacionado(db, registro) {
  const paciente = localizarPaciente(db, registro);
  const triagemId = registro.triagemId ?? registro.id;
  if (paciente) {
    db.pacientes = db.pacientes.filter(item => String(item.id) !== String(paciente.id));
  }

  if (Array.isArray(db.consultas)) {
    db.consultas = db.consultas.filter(consulta =>
      (triagemId === undefined || String(consulta.triagemId) !== String(triagemId)) &&
      (!paciente || String(consulta.pacienteId) !== String(paciente.id))
    );
  }

  return Boolean(paciente);
}

// USUARIOS
app.get("/usuarios", (req, res) => {
  const db = readDB();
  res.json(db.usuarios.map(({ usuario, tipo }) => ({ usuario, tipo })));
});

app.post("/usuarios", (req, res) => {
  const { usuario, senha, tipo } = req.body || {};

  if (typeof usuario !== "string" || !usuario.trim() ||
      typeof senha !== "string" || !senha || !tipo) {
    return res.status(400).json({ erro: "Informe usuário, senha e setor" });
  }

  const db = readDB();
  const nomeUsuario = usuario.trim();

  if (db.usuarios.some(u => u.usuario.toLowerCase() === nomeUsuario.toLowerCase())) {
    return res.status(409).json({ erro: "Este usuário já está cadastrado" });
  }

  const novoUsuario = { usuario: nomeUsuario, senha, tipo };
  db.usuarios.push(novoUsuario);
  writeDB(db);

  res.status(201).json({ usuario: novoUsuario.usuario, tipo: novoUsuario.tipo });
});

// LOGIN
app.post("/login", (req, res) => {
  const db = readDB();
  const body = req.body || {};
  const usuario = typeof body.usuario === "string" ? body.usuario.trim() : "";
  const senha = typeof body.senha === "string" ? body.senha : "";

  const user = db.usuarios.find(u =>
    u.usuario === usuario &&
    u.senha === senha
  );

  if (!user) {
    return res.status(401).json({
      erro: "informações inválidas"
    });
  }

  res.json({ usuario: user.usuario, tipo: user.tipo });
});

// ATENDIMENTO
app.post("/atendimento", (req, res) => {
  const body = req.body || {};
  const nome = typeof body.nome === "string" ? body.nome.trim() : "";
  const cpf = typeof body.cpf === "string" ? body.cpf.trim() : "";
  const sexo = typeof body.sexo === "string" ? body.sexo.trim() : "";
  const sexoOutro = typeof body.sexoOutro === "string" ? body.sexoOutro.trim() : "";
  const estadoCivil = typeof body.estadoCivil === "string" ? body.estadoCivil.trim() : "";

  if (!nome) {
    return res.status(400).json({ erro: "Informe o nome do paciente" });
  }

  if (!/^[0-9]{11}$/.test(cpf)) {
    return res.status(400).json({ erro: "CPF deve conter exatamente 11 números." });
  }

  if (!["masculino", "feminino", "outro"].includes(sexo)) {
    return res.status(400).json({ erro: "Selecione uma opção para o sexo." });
  }

  if (sexo === "outro" && !sexoOutro) {
    return res.status(400).json({ erro: "Preencha o campo \"Nos informe\"." });
  }

  if (!["casado", "solteiro", "divorciado"].includes(estadoCivil)) {
    return res.status(400).json({ erro: "Selecione o estado civil." });
  }

  try {
    const db = readDB();
    db.pacientes = Array.isArray(db.pacientes) ? db.pacientes : [];

    if (db.pacientes.some(paciente => paciente.cpf === cpf)) {
      return res.status(409).json({ erro: "Esse CPF já foi cadastrado." });
    }

    const paciente = {
      id: Date.now(),
      nome,
      cpf,
      sexo,
      sexoOutro,
      estadoCivil,
      tipo: body.tipo,
      status: "triagem",
      createdAt: new Date()
    };

    db.pacientes.push(paciente);
    writeDB(db);

    return res.status(201).json(paciente);
  } catch (erro) {
    console.error("Erro ao cadastrar paciente:", erro);
    return res.status(500).json({
      erro: `Não foi possível salvar o cadastro: ${erro instanceof Error ? erro.message : String(erro)}`
    });
  }
});

// TRIAGEM
app.post("/triagem", (req, res) => {
  const nome = typeof req.body.nome === "string" ? req.body.nome.trim() : "";

  if (!nome) {
    return res.status(400).json({ erro: "Informe o nome do paciente" });
  }

  const db = readDB();
  db.pacientes = Array.isArray(db.pacientes) ? db.pacientes : [];
  db.triagens = Array.isArray(db.triagens) ? db.triagens : [];
  const pacienteRelacionado = localizarPaciente(db, { nome }, true);

  let risco = req.body.risco;

  if (req.body.temperatura >= 39) {
    risco = "vermelho";
  } else if (req.body.temperatura >= 38) {
    risco = "amarelo";
  } else if (!risco) {
    risco = "verde";
  }

  const triagem = {
    id: Date.now(),
    nome,
    sintoma: req.body.sintoma,
    temperatura: req.body.temperatura,
    alergia: req.body.alergia,
    observacao: req.body.observacao,
    risco,
    pacienteId: pacienteRelacionado ? pacienteRelacionado.id : null,
    status: "aguardando_medico",
    createdAt: new Date()
  };

  if (pacienteRelacionado) {
    pacienteRelacionado.status = "aguardando_medico";
  }

  try {
    db.triagens.push(triagem);
    writeDB(db);
  } catch (erro) {
    console.error("Erro ao salvar triagem no banco de dados:", erro);
    return res.status(500).json({ erro: "Não foi possível salvar a triagem no banco de dados" });
  }

  res.status(201).json(triagem);
});

// LISTAR TRIAGENS
app.get("/triagens", (req, res) => {
  const db = readDB();
  res.json(Array.isArray(db.triagens) ? db.triagens : []);
});

// INTERNACOES
app.get("/internacoes", (req, res) => {
  const db = readDB();
  res.json(Array.isArray(db.internacoes) ? db.internacoes : []);
});

app.post("/internacoes", (req, res) => {
  const db = readDB();
  const body = req.body || {};
  const triagens = Array.isArray(db.triagens) ? db.triagens : [];

  if (body.triagemId === undefined || body.triagemId === null) {
    return res.status(400).json({ erro: "Selecione um paciente para internar" });
  }

  const triagemIndex = triagens.findIndex(item =>
    String(item.id) === String(body.triagemId)
  );
  if (triagemIndex === -1) {
    return res.status(404).json({ erro: "Este paciente não está mais na fila médica" });
  }

  const triagem = triagens[triagemIndex];
  const paciente = localizarPaciente(db, triagem);
  const internacao = {
    ...triagem,
    id: Date.now(),
    triagemId: triagem.id,
    pacienteId: paciente ? paciente.id : triagem.pacienteId ?? null,
    status: "aguardando_alta",
    internadoEm: new Date().toISOString()
  };
  db.internacoes = Array.isArray(db.internacoes) ? db.internacoes : [];
  db.internacoes.push(internacao);
  triagens.splice(triagemIndex, 1);
  db.triagens = triagens;
  if (paciente) paciente.status = "internado";

  try {
    writeDB(db);
  } catch (erro) {
    console.error("Erro ao registrar internação:", erro);
    return res.status(500).json({ erro: "Não foi possível registrar a internação" });
  }

  res.status(201).json({ internacao });
});

app.delete("/triagens/:id", (req, res) => {
  const db = readDB();
  const triagens = Array.isArray(db.triagens) ? db.triagens : [];
  const indice = triagens.findIndex(item => String(item.id) === req.params.id);
  if (indice === -1) {
    return res.status(404).json({ erro: "Este paciente não está mais na fila médica" });
  }

  const [triagem] = triagens.splice(indice, 1);
  db.triagens = triagens;
  const cadastroRemovido = removerPacienteRelacionado(db, triagem);

  try {
    writeDB(db);
  } catch (erro) {
    console.error("Erro ao dar alta ao paciente:", erro);
    return res.status(500).json({ erro: "Não foi possível dar alta ao paciente" });
  }

  res.json({ cadastroRemovido });
});

app.delete("/internacoes/:id", (req, res) => {
  const db = readDB();
  const internacoes = Array.isArray(db.internacoes) ? db.internacoes : [];
  const indice = internacoes.findIndex(item => String(item.id) === req.params.id);
  if (indice === -1) {
    return res.status(404).json({ erro: "Esta internação não está mais ativa" });
  }

  const [internacao] = internacoes.splice(indice, 1);
  db.internacoes = internacoes;
  if (Array.isArray(db.triagens)) {
    db.triagens = db.triagens.filter(item => String(item.id) !== String(internacao.triagemId));
  }
  const cadastroRemovido = removerPacienteRelacionado(db, internacao);

  try {
    writeDB(db);
  } catch (erro) {
    console.error("Erro ao dar alta ao paciente internado:", erro);
    return res.status(500).json({ erro: "Não foi possível dar alta ao paciente" });
  }

  res.json({ cadastroRemovido });
});

// TV
app.get("/tv/chamada", (req, res) => {
  const db = readDB();
  const historico = db.tvChamadas || [];
  res.json({ chamada: historico[0] || null, historico });
});

app.post("/tv/chamada", (req, res) => {
  const paciente = typeof req.body.paciente === "string"
    ? req.body.paciente.trim()
    : "";
  const localNumero = typeof req.body.localNumero === "string"
    ? req.body.localNumero.trim()
    : "";

  if (!paciente || !/^\d+$/.test(localNumero)) {
    return res.status(400).json({ erro: "Informe o nome do paciente e um número de guichê válido" });
  }

  const db = readDB();
  db.tvChamadas = db.tvChamadas || [];
  const chamada = {
    id: Date.now(),
    paciente,
    localTipo: "GUICHÊ",
    localNumero,
    createdAt: new Date()
  };

  db.tvChamadas.unshift(chamada);
  db.tvChamadas = db.tvChamadas.slice(0, 20);
  writeDB(db);

  res.status(201).json({ chamada });
});

// MEDICAÇÕES DISPONÍVEIS NO ESTOQUE
app.get("/lista-medicacoes", (req, res) => {
  const db = readDB();
  const estoque = Array.isArray(db.estoque) ? db.estoque : [];
  res.json(estoque
    .filter(medicamento => medicamento.quantidade > 0)
    .map(({ id, nome, quantidade, unidade }) => ({ id, nome, quantidade, unidade })));
});

// ESTOQUE
app.get("/estoque", (req, res) => {
  const db = readDB();
  res.json(Array.isArray(db.estoque) ? db.estoque : []);
});

app.post("/estoque", (req, res) => {
  const nome = typeof req.body.nome === "string" ? req.body.nome.trim() : "";
  const { quantidade, unidade, categoria } = req.body;

  if (!nome || !Number.isInteger(quantidade) || quantidade <= 0 ||
      typeof unidade !== "string" || !unidade.trim() ||
      typeof categoria !== "string" || !categoria.trim()) {
    return res.status(400).json({ erro: "Informe o medicamento, uma quantidade válida, a unidade e a categoria" });
  }

  const db = readDB();
  db.estoque = Array.isArray(db.estoque) ? db.estoque : [];
  const medicamento = {
    id: Date.now(),
    nome,
    quantidade,
    unidade: unidade.trim(),
    categoria: categoria.trim(),
    createdAt: new Date()
  };

  db.estoque.push(medicamento);
  writeDB(db);

  res.status(201).json({ mensagem: "Medicamento registrado no estoque.", medicamento });
});

app.patch("/estoque/:id", (req, res) => {
  const quantidade = req.body.quantidade;
  if (!Number.isInteger(quantidade)) {
    return res.status(400).json({ erro: "Informe uma quantidade inteira válida" });
  }

  const db = readDB();
  db.estoque = Array.isArray(db.estoque) ? db.estoque : [];
  const medicamento = db.estoque.find(item => String(item.id) === req.params.id);
  if (!medicamento) {
    return res.status(404).json({ erro: "Medicamento não encontrado" });
  }

  const novaQuantidade = medicamento.quantidade + quantidade;
  if (novaQuantidade < 0) {
    return res.status(400).json({ erro: "A quantidade em estoque não pode ficar negativa" });
  }

  medicamento.quantidade = novaQuantidade;
  writeDB(db);
  res.json({ medicamento });
});

app.delete("/estoque/:id", (req, res) => {
  const db = readDB();
  db.estoque = Array.isArray(db.estoque) ? db.estoque : [];
  const indice = db.estoque.findIndex(item => String(item.id) === req.params.id);
  if (indice === -1) {
    return res.status(404).json({ erro: "Medicamento não encontrado" });
  }

  const [medicamento] = db.estoque.splice(indice, 1);
  writeDB(db);
  res.json({ medicamento });
});

// CONSULTA
app.post("/consulta", (req, res) => {
  const db = readDB();
  const body = req.body || {};
  const triagens = Array.isArray(db.triagens) ? db.triagens : [];
  if (body.triagemId === undefined || body.triagemId === null) {
    return res.status(400).json({ erro: "Selecione uma triagem para atender o paciente" });
  }

  const triagemIndex = triagens.findIndex(item =>
    String(item.id) === String(body.triagemId)
  );
  if (triagemIndex === -1) {
    return res.status(404).json({ erro: "Esta triagem não está mais na fila de atendimento" });
  }

  const estoque = Array.isArray(db.estoque) ? db.estoque : [];
  const medicamento = estoque.find(item =>
    String(item.id) === String(body.medicamentoId)
  );

  if (!medicamento || medicamento.quantidade <= 0) {
    return res.status(409).json({
      erro: "Este medicamento não está disponível no estoque. Atualize a lista e selecione outro."
    });
  }

  const consulta = {
    id: Date.now(),
    paciente: triagens[triagemIndex].nome,
    triagemId: triagens[triagemIndex].id,
    pacienteId: triagens[triagemIndex].pacienteId ?? null,
    diagnostico: body.diagnostico,
    medicacao: medicamento.nome,
    obs: body.obs,
    createdAt: new Date()
  };

  medicamento.quantidade -= 1;
  db.estoque = estoque;
  db.consultas.push(consulta);
  triagens.splice(triagemIndex, 1);
  db.triagens = triagens;
  writeDB(db);

  res.json({
    consulta,
    medicamento,
    estoqueZerado: medicamento.quantidade === 0
  });
});

// MEDICAÇÕES
app.get("/medicacoes", (req, res) => {
  const db = readDB();
  res.json(db.consultas);
});

// Mantém a exportação para o Vercel e permite iniciar a API localmente.
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Servidor rodando em http://localhost:${PORT}/`);
  });
}

module.exports = app;