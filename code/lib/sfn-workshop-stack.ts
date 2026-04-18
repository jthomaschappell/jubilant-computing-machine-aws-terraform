import { Stack, StackProps } from 'aws-cdk-lib';
import { Construct } from 'constructs';
import { Callback } from './callback-stack';
import { SagaPattern } from './saga-pattern-stack';
import { ProcessArrays } from './process-arrays-stack';
import { ErrorHandling } from './error-handling-stack';
import { ExternalSystem } from './external-system-stack';
import { ParallelState } from './parallel-state-stack';
import { NestedWorkflow } from './nested-workflow-stack';
import { VersionAlias } from './version-alias-stack';
import { VersionAliasCICD } from './version-alias-cicd-update-stack';
import { HumanApproval } from './human-approval-stack';
import { DistributedMap } from './distributed-map-stack';
import { GenAIDocProcessing } from './genai-doc-processing-stack';
import { HttpIntegration } from './http-integration-stack';
import { MapEcs } from './map-ecs-stack';
import { SyncJob } from './sync-job-stack';
import { ProductFeedback } from './product-feedback-stack';
import { TextSummarization } from './text-summarization-stack';
import { LangTranslation } from './lang-translation-stack';
import { ApigwCwConstruct } from './constructs/apigw-cw-construct';
import { StateMachineRoleConstruct } from './constructs/state-machine-role-construct';

export class SfnWorkshopStack extends Stack {
  constructor(scope: Construct, id: string, props?: StackProps) {
    super(scope, id, props);

    // create the state machine execution role
    const stateMachineRole = new StateMachineRoleConstruct(this, 'StateMachineRoleConstruct');
    
    // setup the API Gateway Cloud Watch role at the account level
    const apigwCw = new ApigwCwConstruct(this, 'ApigwCwConstruct');
    
    // create callback stack resources
    const callback = new Callback(this, 'Callback', {
      description: 'This stack creates resources for callback module'
    });

    // create saga pattern stack resources
    const sagaPattern = new SagaPattern(this, 'SagaPattern', {
      description: 'This stack creates resources for saga pattern module'
    });

    // create process arrays stack resources
    const processArrays = new ProcessArrays(this, 'ProcessArrays', {
      description: 'This stack creates resources for processing arrays of data module'
    });

    // create error handling stack resources
    const errorHandling = new ErrorHandling(this, 'ErrorHandling', {
      description: 'This stack creates resources for error handling module'
    });

    // create external system stack resources
    const externalSystem = new ExternalSystem(this, 'ExternalSystem', {
      description: 'This stack creates resources for wait for external system module'
    });

    //create parallel state stack resources
    const parallelState = new ParallelState(this, 'ParallelState', {
      description: 'This stack creates resources for processing data in parallel module'
    });

    // create nested workflow stack resources
    const nestedWorkflow = new NestedWorkflow(this, 'NestedWorkflow', {
      description: 'This stack creates resources for optimizing costs module'
    });

    // create version alias stack resources
    const versionAlias = new VersionAlias(this, 'VersionAlias', {
      description: 'This stack creates resources for versions and aliases module'
    });

    // create version alias cicd stack resources
    const versionAliasCICD = new VersionAliasCICD(this, 'VersionAliasCICD', {
      description: 'This stack creates resources for versions and aliases with cicd module'
    });

    // create human approval stack resources
    const humanApproval = new HumanApproval(this, 'HumanApproval', {
      description: 'This stack creates resources for human approval module'
    });

    // create distributed map stack resources
    const distributedMap = new DistributedMap(this, 'DistributedMap', {
      description: 'This stack creates resources for distributed map module'
    });

    // create genai document processing stack resources
    const genaiDocProcessing = new GenAIDocProcessing(this, 'GenAIDocProcessing', {
      description: 'This stack creates resources for integration with bedrock module'
    });

    // create http integration stack resources
    const httpIntegration = new HttpIntegration(this, 'HttpIntegration', {
      description: 'This stack creates resources for external http integration module'
    });

    // create map ecs stack resources
    const mapEcs = new MapEcs(this, 'MapEcs', {
      description: 'This stack creates resources for integrate with amazon ecs module'
    });

    //create sync job stack resources
    const syncJob = new SyncJob(this, 'SyncJob', {
      description: 'This stack creates resources for run a sync job module'
    });

    // create product feedback stack resources
    const productFeedback = new ProductFeedback(this, 'ProductFeedback', {
      verifiedEmail: 'abc@abc.com',
      description: 'This stack creates resources for product feedback module'
    });

    // create text summarization stack resources
    const textSummarization = new TextSummarization(this, 'TextSummarization', {
      description: 'This stack creates resources for text summarization module'
    });

    // create language translation stack resources
    const langTranslation = new LangTranslation(this, 'LangTranslation', {
      targetLanguage: 'es',
      verifiedEmail: 'abc@abc.com',
      description: 'This stack creates resources for language translation module'
    });
  }
}
