// Chequeos estaticos de supabase/migrations/034_fix_cerrar_comisiones_variable_r.sql.
// Bug que corrige: cerrar_comisiones declaraba la variable `r jsonb` y a la vez usaba `r` como alias de
// `jsonb_array_elements(...) r` => Postgres 42702 "column reference r is ambiguous" y ningun cierre se
// podia confirmar. Los tests de SQL son estaticos (no hay Postgres en CI), asi que este escaner busca
// justamente ese choque variable/alias para que no vuelva a pasar en ninguna migracion nueva.
import fs from 'fs';
import path from 'path';

const dir = path.join(__dirname, '..', '..', '..', 'supabase', 'migrations');
const leer = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
const sinComentarios = (t) => t.split('\n').filter(l => !l.trim().startsWith('--')).join('\n');

// Devuelve [{ funcion, nombre }] por cada variable declarada que tambien se usa como alias de FROM.
const choques = (sql) => {
  const out = [];
  // Un trozo por funcion; solo las plpgsql tienen variables (las `language sql` no).
  for (const trozo of sql.split(/create or replace function /i).slice(1)) {
    const nombre = (trozo.match(/^public\.(\w+)\(/) || [])[1];
    if (!nombre || !/language plpgsql/i.test(trozo.slice(0, 400))) continue;
    const ini = trozo.indexOf('$$');
    const fin = trozo.indexOf('$$', ini + 2);
    if (ini < 0 || fin < 0) continue;
    const cuerpo = trozo.slice(ini + 2, fin);
    const iDecl = cuerpo.search(/\bdeclare\b/i);
    const iBegin = cuerpo.search(/\bbegin\b/i);
    if (iDecl < 0 || iBegin < iDecl) continue;
    const decl = cuerpo.slice(iDecl + 7, iBegin);
    const resto = cuerpo.slice(iBegin);
    for (const d of decl.matchAll(/^\s*([a-z_]\w*)\s+[a-z]/gim)) {
      const n = d[1];
      if (new RegExp(`\\)\\s+(?:as\\s+)?${n}(?=\\s*(?:\\n|\\)|,|;|where\\b|on\\b|cross\\b|join\\b))`, 'i').test(resto)) out.push({ funcion: nombre, nombre: n });
    }
  }
  return out;
};

describe('migracion 034 cerrar_comisiones sin variable "r" ambigua', () => {
  const sql = sinComentarios(leer('034_fix_cerrar_comisiones_variable_r.sql'));

  it('el escaner detecta el bug en la 014 (la version rota)', () => {
    const rotos = choques(sinComentarios(leer('014_lote_operacion_rendicion.sql')));
    expect(rotos).toContainEqual({ funcion: 'cerrar_comisiones', nombre: 'r' });
  });

  it('la 034 no tiene ninguna variable que choque con un alias', () => {
    expect(choques(sql)).toEqual([]);
    expect(sql).not.toMatch(/^\s+r\s+jsonb;/m);
    expect(sql).toMatch(/v_ren\s+jsonb;/);
  });

  it('es transaccional, exige la 014, no borra datos y mantiene los permisos', () => {
    expect(sql).toMatch(/Falta la migracion 014/);
    expect(sql).toMatch(/^begin;/m);
    expect(sql).toMatch(/^commit;/m);
    expect(sql).not.toMatch(/drop (table|column|function|policy)/i);
    expect(sql).not.toMatch(/delete from public\./i);
    expect(sql).toMatch(/security definer set search_path = public, pg_temp/);
    expect(sql).toMatch(/revoke all on function public\.cerrar_comisiones\(jsonb, jsonb, text, text\) from public;/);
    expect(sql).toMatch(/grant execute on function public\.cerrar_comisiones\(jsonb, jsonb, text, text\) to anon, authenticated;/);
  });

  it('conserva las garantias de la 014: PIN de admin, lock global y validaciones de servidor', () => {
    expect(sql).toMatch(/verificar_pin\(v_admin_id, p_admin_pin\)/);
    expect(sql).toMatch(/pg_advisory_xact_lock\(hashtext\('comisiones_global'\)\)/);
    expect(sql).toMatch(/_pedido_total_comision\(/);
    expect(sql).toMatch(/'desglose_inconsistente'/);
    expect(sql).toMatch(/'modelo_obsoleto'/);
  });
});
