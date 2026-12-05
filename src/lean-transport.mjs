import {AccountRole,address} from '@solana/kit';
import {SYSTEM_PROGRAM} from './devnet.mjs';

/** Keep the V1 signed bytes unchanged while supplying Lean's public workspace.
 * The scratch account contains verifier intermediates, never secret keys.
 * One shared devnet scratch account serializes concurrent vault transactions.
 */
export function leanInstruction(instruction,{program,scratch}){
  address(program);address(scratch);
  if(instruction.programAddress!==program)return instruction;
  const accounts=instruction.accounts??[],outer=instruction.data?.[0];
  const workspace={address:address(scratch),role:AccountRole.WRITABLE};
  const system={address:address(SYSTEM_PROGRAM),role:AccountRole.READONLY};
  if(accounts.some(a=>a.address===scratch)||scratch===program||scratch===SYSTEM_PROGRAM)
    throw new Error('The Lean verification workspace must be a distinct account');
  if(outer===0){
    if(accounts.length!==3||accounts[2].address!==SYSTEM_PROGRAM)throw new Error('Unexpected V1 initialization accounts');
    return {...instruction,accounts:[...accounts.slice(0,2),workspace,system]};
  }
  if(outer===1||outer===2){
    const expected=outer===1&&instruction.data[125]===1?2:1;
    if(accounts.length!==expected)throw new Error('Unexpected V1 vault accounts');
    return {...instruction,accounts:[...accounts,workspace,system]};
  }
  throw new Error('Unsupported Lean vault instruction');
}

export function withLeanTransport(client,configuration){
  const transport={program:configuration.program.program,scratch:configuration.scratch};
  return {...client,submit:(instruction,payer,options)=>client.submit(
    Array.isArray(instruction)?instruction.map(i=>leanInstruction(i,transport)):leanInstruction(instruction,transport),payer,options)};
}

/** Check public verifier workspace before a role creates an authorization. */
export async function verifyLeanWorkspace(client,configuration){
  const program=address(configuration.program.program),scratch=address(configuration.scratch);
  if(scratch===program||scratch===SYSTEM_PROGRAM)throw new Error('Invalid Lean verification workspace');
  const account=(await client.getAccount(scratch)).value;
  if(!account||account.owner!==program||account.executable||account.data?.[1]!=='base64'||atob(account.data[0]).length!==8704)
    throw new Error('The Lean verification workspace is unavailable or invalid. Signing is disabled.');
}
