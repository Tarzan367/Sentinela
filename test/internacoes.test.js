const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, before, beforeEach, test } = require("node:test");

const diretorioTemporario = fs.mkdtempSync(path.join(os.tmpdir(), "sentinela-internacoes-"));
const arquivoDB = path.join(diretorioTemporario, "db.json");
process.env.DB_FILE = arquivoDB;
const app = require("../api");

let servidor;
let baseUrl;

function criarBancoInicial() {
  return {
    usuarios: [],
    pacientes: [
      { id: 1, nome: "Ana", status: "aguardando_medico" },
      { id: 2, nome: "Bia", status: "aguardando_medico" },
      { id: 3, nome: "Caio", status: "internado" }
    ],
    triagens: [
      { id: 10, nome: "Ana", pacienteId: 1, risco: "verde" },
      { id: 11, nome: "Bia", pacienteId: 2, risco: "amarelo" }
    ],
    consultas: [
      { id: 30, paciente: "Caio", pacienteId: 3, triagemId: 12 }
    ],
    internacoes: [
      { id: 20, nome: "Caio", pacienteId: 3, triagemId: 12, status: "aguardando_alta" }
    ]
  };
}

async function requisitar(caminho, opcoes) {
  return fetch(`${baseUrl}${caminho}`, opcoes);
}

before(async () => {
  fs.writeFileSync(arquivoDB, JSON.stringify(criarBancoInicial()));
  servidor = app.listen(0);
  await new Promise(resolve => servidor.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${servidor.address().port}`;
});

beforeEach(() => {
  fs.writeFileSync(arquivoDB, JSON.stringify(criarBancoInicial()));
});

after(async () => {
  if (servidor) {
    await new Promise((resolve, reject) => {
      servidor.close(erro => erro ? reject(erro) : resolve());
    });
  }
  fs.rmSync(diretorioTemporario, { recursive: true, force: true });
  delete process.env.DB_FILE;
});

test("internar move o paciente da fila médica para a lista de internações", async () => {
  const resposta = await requisitar("/internacoes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ triagemId: 10 })
  });

  assert.equal(resposta.status, 201);
  const banco = JSON.parse(fs.readFileSync(arquivoDB, "utf8"));
  assert.equal(banco.triagens.some(item => item.id === 10), false);
  assert.equal(banco.internacoes.length, 2);
  assert.equal(banco.internacoes[1].pacienteId, 1);
  assert.equal(banco.pacientes.find(item => item.id === 1).status, "internado");
});

test("triagem associa o cadastro único para que a alta o remova corretamente", async () => {
  const bancoInicial = criarBancoInicial();
  bancoInicial.pacientes[0].status = "triagem";
  fs.writeFileSync(arquivoDB, JSON.stringify(bancoInicial));

  const respostaTriagem = await requisitar("/triagem", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ nome: "Ana", sintoma: "febre", risco: "amarelo" })
  });
  assert.equal(respostaTriagem.status, 201);
  const triagem = await respostaTriagem.json();
  assert.equal(triagem.pacienteId, 1);

  const respostaAlta = await requisitar(`/triagens/${triagem.id}`, { method: "DELETE" });
  assert.equal(respostaAlta.status, 200);
  assert.equal((await respostaAlta.json()).cadastroRemovido, true);

  const banco = JSON.parse(fs.readFileSync(arquivoDB, "utf8"));
  assert.equal(banco.pacientes.some(item => item.id === 1), false);
  assert.equal(banco.triagens.some(item => item.id === triagem.id), false);
});

test("dar alta remove a internação, o paciente e sua consulta associada", async () => {
  const resposta = await requisitar("/internacoes/20", { method: "DELETE" });

  assert.equal(resposta.status, 200);
  assert.equal((await resposta.json()).cadastroRemovido, true);
  const banco = JSON.parse(fs.readFileSync(arquivoDB, "utf8"));
  assert.equal(banco.internacoes.some(item => item.id === 20), false);
  assert.equal(banco.pacientes.some(item => item.id === 3), false);
  assert.equal(banco.consultas.some(item => item.pacienteId === 3), false);
});

test("dar alta direto da fila remove a triagem e o cadastro associado", async () => {
  const resposta = await requisitar("/triagens/10", { method: "DELETE" });

  assert.equal(resposta.status, 200);
  assert.equal((await resposta.json()).cadastroRemovido, true);
  const banco = JSON.parse(fs.readFileSync(arquivoDB, "utf8"));
  assert.equal(banco.triagens.some(item => item.id === 10), false);
  assert.equal(banco.pacientes.some(item => item.id === 1), false);
});

test("internação rejeita triagens que já saíram da fila", async () => {
  const resposta = await requisitar("/internacoes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ triagemId: 999 })
  });

  assert.equal(resposta.status, 404);
});
