// Uma só função na Vercel para toda a API (o plano Hobby aceita no máximo 12 funções).
// O vercel.json reescreve /api/<rota> para cá, e o adaptador descobre a rota pela URL.
import { handleVercel } from "../server/vercel-adapter.js";

export default (req, res) => handleVercel(req, res);
