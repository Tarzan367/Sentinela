const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, before, beforeEach, test } = require("node:test");

const diretorioTemporario = fs.mkdtempSync(path.join(os.tmpdir(), "sentinela-atendimento-"));
const arquivoDB = path.join(diretorioTemporario, "db.json");
process.env.DB_FILE = arquivoDB;
const app = require("../api");

let servidor;
let baseUrl;

before(async () => {
  servidor = app.listen(0);
  await new Promise(resolve => servidor.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${servidor.address().port}`;
});

beforeEach(() => {
  fs.writeFileSync(arquivoDB, JSON.stringify({
    usuarios: [],
    pacientes: [],
    triagens: [],
    consultas: [],
    internacoes: []
  }));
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

async function cadastrarPaciente(paciente = {
  nome: "Ana",
  cpf: "12345678901",
  sexo: "feminino",
  sexoOutro: "",
  estadoCivil: "solteiro",
  tipo: "Particular"
}) {
  return fetch(`${baseUrl}/atendimento`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(paciente)
  });
}

test("informa o campo que impede o cadastro", async () => {
  const resposta = await cadastrarPaciente({ cpf: "12345678901", sexo: "feminino", tipo: "Particular" });

  assert.equal(resposta.status, 400);
  assert.deepEqual(await resposta.json(), { erro: "Informe o nome do paciente" });
});

test("informa quando o CPF já está cadastrado", async () => {
  fs.writeFileSync(arquivoDB, JSON.stringify({
    usuarios: [],
    pacientes: [{ id: 1, nome: "Ana", cpf: "12345678901" }],
    triagens: [],
    consultas: [],
    internacoes: []
  }));

  const resposta = await cadastrarPaciente();

  assert.equal(resposta.status, 409);
  assert.deepEqual(await resposta.json(), { erro: "Esse CPF já foi cadastrado." });
});

test("exige o campo de descrição quando sexo é outro", async () => {
  const resposta = await cadastrarPaciente({
    nome: "Ana",
    cpf: "12345678901",
    sexo: "outro",
    sexoOutro: " ",
    tipo: "Particular"
  });

  assert.equal(resposta.status, 400);
  assert.deepEqual(await resposta.json(), { erro: "Preencha o campo \"Nos informe\"." });
});

test("salva o sexo informado no cadastro do paciente", async () => {
  const resposta = await cadastrarPaciente({
    nome: "Alex",
    cpf: "12345678901",
    sexo: "outro",
    sexoOutro: "Não binário",
    estadoCivil: "solteiro",
    tipo: "Particular"
  });
  const paciente = await resposta.json();
  const banco = JSON.parse(fs.readFileSync(arquivoDB, "utf8"));

  assert.equal(resposta.status, 201);
  assert.equal(paciente.sexo, "outro");
  assert.equal(paciente.sexoOutro, "Não binário");
  assert.equal(banco.pacientes[0].sexoOutro, "Não binário");
});

test("salva o estado civil selecionado no cadastro", async () => {
  const resposta = await cadastrarPaciente({
    nome: "Ana",
    cpf: "12345678901",
    sexo: "feminino",
    sexoOutro: "",
    estadoCivil: "casado",
    tipo: "Particular"
  });
  const paciente = await resposta.json();

  assert.equal(resposta.status, 201);
  assert.equal(paciente.estadoCivil, "casado");
});

test("retorna o motivo quando o banco de dados não pode ser lido", async () => {
  fs.writeFileSync(arquivoDB, "{");

  const resposta = await cadastrarPaciente();
  const dados = await resposta.json();

  assert.equal(resposta.status, 500);
  assert.match(dados.erro, /JSON/);
});
