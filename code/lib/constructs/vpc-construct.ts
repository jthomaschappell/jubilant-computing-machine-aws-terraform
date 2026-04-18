import { Construct } from 'constructs';
import { RemovalPolicy } from 'aws-cdk-lib';
import { Vpc, SubnetType, IpAddresses } from 'aws-cdk-lib/aws-ec2';

export interface VpcConstructProps {
  /**
   * The CIDR block for the VPC
   * @default '10.0.0.0/16'
   */
  readonly cidr?: string;
  
  /**
   * The name prefix for the VPC and related resources
   * @default 'MapEcs'
   */
  readonly namePrefix?: string;
  
  /**
   * Maximum number of Availability Zones to use
   * @default 2
   */
  readonly maxAzs?: number;
  
  /**
   * Whether to enable DNS hostnames
   * @default true
   */
  readonly enableDnsHostnames?: boolean;
  
  /**
   * Whether to enable DNS support
   * @default true
   */
  readonly enableDnsSupport?: boolean;
}

/**
 * A reusable VPC construct that creates a VPC with public and private subnets
 * across multiple Availability Zones with NAT Gateways for private subnet internet access.
 */
export class VpcConstruct extends Construct {
  /**
   * The VPC instance
   */
  public readonly vpc: Vpc;

  /**
   * The private subnets
   */
  public readonly privateSubnets: string[];

  /**
   * The public subnets
   */
  public readonly publicSubnets: string[];

  constructor(scope: Construct, id: string, props: VpcConstructProps = {}) {
    super(scope, id);

    const {
      cidr = '10.0.0.0/16',
      namePrefix = 'MapEcs',
      maxAzs = 2,
      enableDnsHostnames = true,
      enableDnsSupport = true,
    } = props;

    // Create VPC with public and private subnets
    this.vpc = new Vpc(this, 'Vpc', {
      ipAddresses: IpAddresses.cidr(cidr),
      maxAzs,
      enableDnsHostnames,
      enableDnsSupport,
      vpcName: namePrefix,
      subnetConfiguration: [
        {
          name: 'Public',
          subnetType: SubnetType.PUBLIC,
          cidrMask: 18,
          mapPublicIpOnLaunch: true,
        },
        {
          name: 'Private',
          subnetType: SubnetType.PRIVATE_WITH_EGRESS,
          cidrMask: 18,
        },
      ],
      natGateways: maxAzs, // One NAT Gateway per AZ for high availability
    });

    // Apply removal policy to all VPC-related resources
    this.vpc.node.findAll().forEach((child) => {
      if (child.node.defaultChild) {
        const cfnResource = child.node.defaultChild as any;
        if (cfnResource.cfnOptions) {
          cfnResource.cfnOptions.deletionPolicy = RemovalPolicy.DESTROY;
        }
      }
    });

    // Extract subnet IDs for easy access
    this.privateSubnets = this.vpc.privateSubnets.map(subnet => subnet.subnetId);
    this.publicSubnets = this.vpc.publicSubnets.map(subnet => subnet.subnetId);

    // Add tags to the VPC and subnets
    this.vpc.publicSubnets.forEach((subnet, index) => {
      subnet.node.addMetadata('aws-cdk:subnet-name', 'Public');
      subnet.node.addMetadata('aws-cdk:subnet-type', 'Public');
    });

    this.vpc.privateSubnets.forEach((subnet, index) => {
      subnet.node.addMetadata('aws-cdk:subnet-name', 'Private');
      subnet.node.addMetadata('aws-cdk:subnet-type', 'Private');
    });
  }
}
