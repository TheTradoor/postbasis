//! Full Lean initialization, native reference comparison and a continuous V1 lifecycle.
use litesvm::{types::TransactionResult, LiteSVM};
use serde_json::{json, Value};
use solana_account::Account;
use solana_clock::Clock;
use solana_instruction::{AccountMeta, Instruction};
use solana_keypair::Keypair;
use solana_message::{v1, VersionedMessage};
use solana_pubkey::Pubkey;
use solana_signer::Signer;
use solana_transaction::versioned::VersionedTransaction;
use std::{fs,path::PathBuf};

fn root()->PathBuf{PathBuf::from(env!("CARGO_MANIFEST_DIR")).parent().unwrap().to_path_buf()}
fn bytes(v:&Value)->Vec<u8>{hex::decode(v.as_str().unwrap()).unwrap()}
fn key(v:&Value)->Pubkey{Pubkey::new_from_array(bytes(v).try_into().unwrap())}
fn n(v:&Value)->u64{v.as_str().unwrap().parse().unwrap()}
fn clock(vm:&mut LiteSVM,slot:u64){let mut c=vm.get_sysvar::<Clock>();c.slot=slot;vm.set_sysvar(&c);}
fn payer()->Keypair{Keypair::new_from_array([8;32])}
fn scratch()->Pubkey{Pubkey::new_from_array([23;32])}
fn send(vm:&mut LiteSVM,ix:&[Instruction],lean:bool,limit:u32)->(TransactionResult,usize){
    let cfg=v1::TransactionConfig::empty().with_compute_unit_limit(limit)
      .with_loaded_accounts_data_size_limit(64*1024*1024).with_heap_size(if lean{32768}else{262144});
    let msg=v1::Message::try_compile_with_config(&payer().pubkey(),ix,vm.latest_blockhash(),cfg).unwrap();
    let tx=VersionedTransaction::try_new(VersionedMessage::V1(msg),&[&payer()]).unwrap();
    let size=wincode::serialize(&tx).unwrap().len();assert!(size<=4096,"V1 size {size}");
    (vm.send_transaction(tx),size)
}
fn account(lamports:u64,data:Vec<u8>,owner:Pubkey)->Account{Account{lamports,data,owner,executable:false,rent_epoch:u64::MAX}}
fn vm(program:Pubkey,lean:bool)->LiteSVM{
    let mut vm=LiteSVM::new().with_transaction_history(0);
    vm.airdrop(&payer().pubkey(),100_000_000_000).unwrap();clock(&mut vm,1000);
    vm.add_program_from_file(program,root().join(if lean{"public/downloads/postbasis_lean_vault.so"}else{"public/downloads/postbasis_vault.so"})).unwrap();
    vm.set_account(scratch(),account(vm.minimum_balance_for_rent_exemption(8704),vec![0xa5;8704],program)).unwrap();vm
}
fn init(program:Pubkey,c:&Value,lean:bool)->Instruction{
    let mut accounts=vec![AccountMeta::new(payer().pubkey(),true),AccountMeta::new(key(&c["vault"]),false)];
    if lean{accounts.push(AccountMeta::new(scratch(),false));}
    accounts.push(AccountMeta::new_readonly(solana_system_interface::program::ID,false));
    Instruction{program_id:program,accounts,data:bytes(&c["instruction"])}
}
fn run_case(rows:&mut Vec<Value>,program:Pubkey,c:&Value,id:&str,prefund:u64,accepted:bool,compare:bool,
    change:impl Fn(&mut LiteSVM,&mut Vec<Instruction>,bool)){
    let vault=key(&c["vault"]);let mut ends=vec![];
    for lean in if compare{vec![false,true]}else{vec![true]}{
        let mut vm=vm(program,lean);clock(&mut vm,n(&c["slot"]));
        if prefund>0{vm.set_account(vault,account(prefund,vec![],solana_system_interface::program::ID)).unwrap();}
        let mut ix=vec![init(program,c,lean)];change(&mut vm,&mut ix,lean);
        let mut watched=vec![vault,scratch()];watched.extend(ix.iter().flat_map(|i|i.accounts.iter().map(|m|m.pubkey)));
        watched.sort();watched.dedup();watched.retain(|k|*k!=payer().pubkey());
        let before:Vec<_>=watched.iter().map(|k|(*k,vm.get_account(k))).collect();
        let payer_before=vm.get_balance(&payer().pubkey()).unwrap();
        let (result,size)=send(&mut vm,&ix,lean,1_400_000);
        assert_eq!(result.is_ok(),accepted,"{id} lean={lean}: {result:?}");
        if accepted{
            let state=vm.get_account(&vault).unwrap();assert_eq!(state.data,bytes(&c["expectedState"]),"{id}");
            assert_eq!(state.owner,program);assert!(!state.executable);
            assert_eq!(state.lamports,prefund.max(vm.minimum_balance_for_rent_exemption(2825)));
            assert_eq!(payer_before-vm.get_balance(&payer().pubkey()).unwrap(),5000+state.lamports-prefund);
            ends.push(state);
        }else{
            for(k,a)in before{assert_eq!(vm.get_account(&k),a,"{id} rollback {k}");}
            assert_eq!(payer_before-vm.get_balance(&payer().pubkey()).unwrap(),5000,"{id} payer rollback except fee");
        }
        let(cu,error)=match result{Ok(m)=>(m.compute_units_consumed,None),Err(e)=>(e.meta.compute_units_consumed,Some(format!("{:?}",e.err)))};
        if lean&&accepted{assert!(cu<=1_200_000,"{id} compute regression {cu}");}
        rows.push(json!({"id":id,"implementation":if lean{"Lean"}else{"Rust V1"},"accepted":accepted,"computeUnits":cu,"transactionBytes":size,"error":error}));
    }
    if ends.len()==2{assert_eq!(ends[0],ends[1],"{id} complete account differential");}
}

#[test]
fn initialization_and_full_lifecycle(){
    let f:Value=serde_json::from_slice(&fs::read(root().join("lean/fixtures/initialize/cases.json")).unwrap()).unwrap();
    let program=key(&f["program"]);let cases=f["cases"].as_array().unwrap();let base=&cases[0];let mut rows=vec![];
    for c in cases{run_case(&mut rows,program,c,c["id"].as_str().unwrap(),0,c["accepted"].as_bool().unwrap(),true,|_,_,_|{});}
    let reserve=vm(program,true).minimum_balance_for_rent_exemption(2825);
    for value in [1,1000,reserve-1,reserve,reserve+100_000_000]{
        run_case(&mut rows,program,base,&format!("prefunded-{value}"),value,true,true,|_,_,_|{});
    }
    // Both signatures, all signed-domain fields and key encoding boundaries.
    for offset in [0,1,32,33,64,65,72,73,74,968,969,970,971,1866,1867,1874,1875,1876,1915,2540,2541,2542,2581,3206]{
        run_case(&mut rows,program,base,&format!("mutation-{offset}"),0,false,true,|_,ix,_|ix[0].data[offset]^=1);
    }
    for length in [0,1,73,970,1875,2541,3206,3208]{
        run_case(&mut rows,program,base,&format!("length-{length}"),0,false,true,|_,ix,_|ix[0].data.resize(length,0));
    }
    for mutation in ["vault-owner","vault-data","payer-insufficient","readonly-vault","wrong-vault","wrong-system","rollback-after-init"]{
        run_case(&mut rows,program,base,mutation,0,false,true,|v,ix,_|match mutation{
            "vault-owner"=>{v.set_account(key(&base["vault"]),account(100_000_000,vec![],program)).unwrap();},
            "vault-data"=>{v.set_account(key(&base["vault"]),account(100_000_000,vec![1],solana_system_interface::program::ID)).unwrap();},
            "payer-insufficient"=>{let mut a=v.get_account(&payer().pubkey()).unwrap();a.lamports=1_000_000;v.set_account(payer().pubkey(),a).unwrap();},
            "readonly-vault"=>ix[0].accounts[1].is_writable=false,
            "wrong-vault"=>ix[0].accounts[1].pubkey=Pubkey::new_from_array([55;32]),
            "wrong-system"=>{let i=ix[0].accounts.len()-1;ix[0].accounts[i].pubkey=Pubkey::new_from_array([56;32]);},
            "rollback-after-init"=>{let mut fail=ix[0].clone();fail.data=vec![255];ix.push(fail);},_=>unreachable!()});
    }
    for mutation in ["scratch-owner","scratch-short","scratch-long","scratch-readonly","duplicate-payer","duplicate-vault","system-writable","missing-account","extra-account"]{
        run_case(&mut rows,program,base,mutation,0,mutation=="system-writable",false,|v,ix,_|match mutation{
            "scratch-owner"|"scratch-short"|"scratch-long"=>{let mut a=v.get_account(&scratch()).unwrap();match mutation{"scratch-owner"=>a.owner=solana_system_interface::program::ID,"scratch-short"=>a.data.truncate(8703),_=>a.data.push(0)};v.set_account(scratch(),a).unwrap();},
            "scratch-readonly"=>ix[0].accounts[2].is_writable=false,
            "duplicate-payer"=>ix[0].accounts[2].pubkey=payer().pubkey(),
            "duplicate-vault"=>ix[0].accounts[2].pubkey=key(&base["vault"]),
            "system-writable"=>ix[0].accounts[3].is_writable=true,
            "missing-account"=>{ix[0].accounts.pop();},
            "extra-account"=>ix[0].accounts.push(AccountMeta::new_readonly(Pubkey::new_from_array([66;32]),false)),_=>unreachable!()});
    }
    // A full sequence starts with the Lean-created account, without state injection.
    let life:Value=serde_json::from_slice(&fs::read(root().join("lean/fixtures/lifecycle/cases.json")).unwrap()).unwrap();
    let vault=key(&base["vault"]);assert_eq!(vault,key(&life["vault"]));let recipient=key(&life["recipient"]);
    let mut end=vec![];let mut trace=vec![];
    for lean in [false,true]{
        let mut v=vm(program,lean);let r=send(&mut v,&[init(program,base,lean)],lean,1_400_000).0.unwrap();
        trace.push(json!({"id":"initialize","lean":lean,"computeUnits":r.compute_units_consumed}));
        let initialized=v.get_account(&vault);let scratch_before=v.get_account(&scratch());
        let repeated=send(&mut v,&[init(program,base,lean)],lean,1_400_000).0;
        assert!(repeated.is_err(),"Repeated initialization must fail");
        assert_eq!(v.get_account(&vault),initialized);assert_eq!(v.get_account(&scratch()),scratch_before);
        send(&mut v,&[solana_system_interface::instruction::transfer(&payer().pubkey(),&vault,1_000_000_000),
            solana_system_interface::instruction::transfer(&payer().pubkey(),&recipient,10_000_000)],lean,1_400_000).0.unwrap();
        for c in life["sequence"].as_array().unwrap(){
            clock(&mut v,n(&c["slot"]));assert_eq!(v.get_account(&vault).unwrap().data,bytes(&c["beforeState"]));
            let mut accounts=vec![AccountMeta::new(vault,false)];if c["kind"]=="transfer"{accounts.push(AccountMeta::new(recipient,false));}
            if lean{accounts.extend([AccountMeta::new(scratch(),false),AccountMeta::new_readonly(solana_system_interface::program::ID,false)]);}
            let before=v.get_account(&vault);let scratch_before=v.get_account(&scratch());
            let result=send(&mut v,&[Instruction{program_id:program,accounts,data:bytes(&c["instruction"])}],lean,1_400_000).0;
            assert_eq!(result.is_ok(),c["accepted"].as_bool().unwrap(),"sequence {} lean={lean}: {result:?}",c["id"]);
            assert_eq!(v.get_account(&vault).unwrap().data,bytes(&c["expectedState"]));
            assert_eq!(v.get_account(&vault).unwrap().lamports,reserve+n(&c["expectedBalance"]));
            let cu=match result{Ok(m)=>m.compute_units_consumed,Err(e)=>{assert_eq!(v.get_account(&vault),before);assert_eq!(v.get_account(&scratch()),scratch_before);e.meta.compute_units_consumed}};
            trace.push(json!({"id":c["id"],"lean":lean,"computeUnits":cu}));
        }
        end.push((v.get_account(&vault),v.get_account(&recipient)));
    }
    assert_eq!(end[0],end[1]);
    let lean:Vec<_>=rows.iter().filter(|r|r["implementation"]=="Lean").collect();
    let record=json!({"schema":1,"status":"passed","cases":lean.len(),"differentialCases":rows.iter().filter(|r|r["implementation"]=="Rust V1").count(),
      "maximumAcceptedComputeUnits":lean.iter().filter(|r|r["accepted"]==true).map(|r|r["computeUnits"].as_u64().unwrap()).max().unwrap(),
      "sequenceSteps":life["sequence"].as_array().unwrap().len(),"results":rows,"sequence":trace});
    fs::write(root().join("public/evidence/lean-initialize.json"),serde_json::to_string_pretty(&record).unwrap()+"\n").unwrap();
    println!("Initialization {} cases; {} comparisons; max {} CU",record["cases"],record["differentialCases"],record["maximumAcceptedComputeUnits"]);
}
