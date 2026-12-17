# 分册 03-06：Spring Data 与事务

> 来源：傅健《Spring 编程常见错误 50 例》第 18–20 讲。本册是 [AGENT.md](../../AGENT.md) 的分册之一。
> 规则词义：`MUST` = 必须，`MUST NOT` = 禁止，`SHOULD` = 建议。

## 一、Spring Data

### 1.1 读与取的序列化器不一致
**症状**：同一份数据由一个组件写入、由另一个组件读取，读出来是 `null` 或反序列化异常。机械特征：项目中同时出现 `RedisTemplate` 与 `StringRedisTemplate`（或两个手工构造的 `RedisTemplate` 实例），一个负责写、一个负责读，且没有显式统一 `keySerializer` / `valueSerializer` / `hashKeySerializer` / `hashValueSerializer`。
**错误写法**：
```java
// 用 StringRedisTemplate 写，用 RedisTemplate 读
stringRedisTemplate.opsForValue().set("mykey", "myvalue");
Object v1 = stringRedisTemplate.opsForValue().get("mykey"); // myvalue
Object v2 = redisTemplate.opsForValue().get("mykey");       // null
```
**正确写法**：
```java
// 读写使用同一个 Template，且四个 Serializer 完全一致
RedisTemplate<String, Object> template = new RedisTemplate<>();
template.setKeySerializer(RedisSerializer.string());
template.setValueSerializer(RedisSerializer.json());
template.setHashKeySerializer(RedisSerializer.string());
template.setHashValueSerializer(RedisSerializer.json());
```
**规则**：
- MUST 保证写入方与读取方使用同一个 Template 实例（或完全等价的 Template 配置）。
- MUST 保证 `keySerializer`、`valueSerializer`、`hashKeySerializer`、`hashValueSerializer` 在读写两端逐一对应相同，而不是只看 Template 的泛型参数。
- MUST NOT 在跨项目、跨服务共享同一份 Redis 数据时，一端用 `StringRedisSerializer`、另一端依赖 `JdkSerializationRedisSerializer` 这类不同实现。
- SHOULD 在代码评审或升级 Spring Data 版本时，把 Redis 序列化方式当作对外契约显式配置并固化，而不是依赖框架默认值。
**原文依据**：第 18 讲·案例 1，key 与 value 都要经序列化后才会写入 Redis，`StringRedisTemplate` 的构造器把四个 Serializer 都设为 `RedisSerializer.string()`（即 `StringRedisSerializer`），而 `RedisTemplate` 默认走 `JdkSerializationRedisSerializer`，两者对同一个 `"mykey"` 序列化出的字节不同，因此互相读不到。
**例外/边界**：原文说明 `AbstractOperations#rawKey` 会在「写入 Redis 或从 Redis 读取数据之前」对 key 做序列化，因此 key 与 value 都受 Serializer 影响；原文未涉及 Hash、List 等其余数据结构在使用不同 Serializer 时的具体表现，也未讨论存量数据的序列化方式迁移与双写过渡方案。

### 1.2 把 Spring Data 的默认值当成正确值
**症状**：写入成功、无任何报错，但紧接着读不到刚写入的数据，且问题不能 100% 复现。机械特征：使用 Spring Data Cassandra（或同类 Spring Data 模块）时，代码与配置文件里都没有出现一致性级别、超时、序列化等关键配置项，完全依赖 driver 内置默认值。
**错误写法**：
```java
// 不配置任何一致性级别，直接使用 driver 默认的 LOCAL_ONE
@Configuration
@EnableCassandraRepositories
public class CassandraConfig extends AbstractCassandraConfiguration {
    // 没有覆盖 driverConfigLoaderBuilderCustomizer
}
```
**正确写法**：
```java
@Override
protected SessionBuilderConfigurer getSessionBuilderConfigurer() {
    return cqlSessionBuilder -> {
        DefaultProgrammaticDriverConfigLoaderBuilder builder =
                new DefaultProgrammaticDriverConfigLoaderBuilder();
        driverConfigLoaderBuilderCustomizer().customize(builder);
        cqlSessionBuilder.withConfigLoader(builder.build());
        return cqlSessionBuilder;
    };
}

@Bean
public DriverConfigLoaderBuilderCustomizer driverConfigLoaderBuilderCustomizer() {
    return loaderBuilder -> loaderBuilder
            .withString(REQUEST_CONSISTENCY, ConsistencyLevel.LOCAL_QUORUM.name());
}
```
**规则**：
- MUST 在使用 Spring Data Cassandra 前显式确认并覆盖一致性级别，多节点、多数据中心且备份数大于 1 时 MUST 使用 `LOCAL_QUORUM`（而非默认的 `LOCAL_ONE`）。
- MUST 在引入任一 Spring Data 模块时逐项核对默认配置（一致性、超时、序列化等）是否符合当前部署形态，并在项目内显式声明取值。
- MUST NOT 以「代码没报错、启动正常」作为默认配置可用的依据。
- SHOULD 按 Cassandra 的 R + W > N 原则选取读写一致性级别。
**原文依据**：第 18 讲·案例 2，Spring Data Cassandra 实际依赖 `java-driver-core` 内 `reference.conf` 的默认值，其中 `basic.request.consistency = LOCAL_ONE`；备份 3 份时写一个节点即返回、读另一个节点即返回，就可能读空，而单机学习环境下 `LOCAL_ONE` 恰恰是最合适的，因此该默认值「不见得适合产线」。
**例外/边界**：原文以备份 3 份、数据分布在 A、B、C 三个节点为例说明：读写都用 `LOCAL_ONE` 时，写入节点 A 即返回、随后读取节点 C 也即返回，就可能读空；而单机学习环境下只有一个节点、读写只能命中同一台，`LOCAL_ONE` 反而是最合适的，这正是 driver 把它设为默认值的原因。原文未给出其余默认配置项（如超时、重试）的具体取值；原文代码中的 `LOCAL_QUARM` 系原文笔误，正确枚举名为 `ConsistencyLevel.LOCAL_QUORUM`。

### 1.3 自定义 Session 造成冗余的 Session
**症状**：内存占用异常放大（如出现 4 个 40M 以上的 Metadata 占用），或日志中同一资源被初始化多次。机械特征：某个 `@Configuration` 类继承自 Spring Data 的抽象配置类（如 `AbstractCassandraConfiguration`、`AbstractSessionConfiguration`），并在子类中用 `@Bean` 重新定义了一个**方法名与父类不同**的同类 Bean（如父类 `cassandraSession()`，子类写成 `session()`）。
**错误写法**：
```java
@Configuration
@EnableCassandraRepositories
public class CassandraConfig extends AbstractCassandraConfiguration {
    @Bean
    @Primary
    public CqlSessionFactoryBean session() {   // 方法名与父类 cassandraSession() 不同
        log.info("init session");
        return new CqlSessionFactoryBean();
    }
}
```
**正确写法**：
```java
@Configuration
@EnableCassandraRepositories
public class CassandraConfig extends AbstractCassandraConfiguration {
    @Bean
    @Primary
    public CqlSessionFactoryBean cassandraSession() {   // 覆盖父类同名 Bean 方法
        log.info("init session");
        return new CqlSessionFactoryBean();
    }
}
```
**规则**：
- MUST 在继承 Spring Data 抽象配置类并自定义 Session 类 Bean 时，使用与父类**同名**的 `@Bean` 方法覆盖，而不是另起方法名。
- MUST NOT 在子类中以不同方法名定义与父类同类型的 `@Bean`，否则会同时存在两个 Bean。
- SHOULD 在启动日志中确认 Session / 连接类 Bean 只被创建一次（原文示例在方法内打印 `init session`，可据此判断）。
**原文依据**：第 18 讲·案例 3，子类 `@Bean` 方法覆盖父类同名方法时只产生一个 Bean；一旦方法名不同（`session()` 对 `cassandraSession()`）就会产生两个 Bean；又因为 `CqlSessionFactoryBean#afterPropertiesSet` 会分别创建 `systemSession` 与 `session`，两者都 `refreshSchema()` 获取 Metadata，所以占用进一步翻倍。
**例外/边界**：原文先用一个简化的 `BaseConfig` / `Config` 示例验证该规律：子类中与父类**同名**的 `@Bean` 方法覆盖父类实现时只产生一个 Bean，方法名不同（`service()` 对 `service2()`）则产生两个；该示例中为了让程序正常启动，`BaseConfig` 与 `Config` 不能同时落在扫描范围内，需要按包结构组织代码。原文未涉及 `@Primary` 在两个同类型 Bean 并存时对注入行为的具体影响，也未给出 Metadata 内存占用的量化基线。

## 二、事务（上）

### 2.1 抛出受检异常，事务不回滚
**症状**：异常正常抛出、日志可见，但数据库里那条记录已经写入，事务没有回滚。机械特征：`@Transactional` 上**没有** `rollbackFor`，而方法内部 `throw` 的是 `Exception`（受检异常）而非 `RuntimeException` / `Error`；或方法签名 `throws Exception` 且方法体抛 `new Exception(...)`。
**错误写法**：
```java
@Transactional   // 未指定 rollbackFor
public void saveStudent(String realname) throws Exception {
    studentMapper.saveStudent(student);
    if (student.getRealname().equals("小明")) {
        throw new Exception("该学生已存在");   // 受检异常，默认不回滚
    }
}
```
**正确写法**：
```java
@Transactional(rollbackFor = Exception.class)   // 方式一：声明回滚异常类型
public void saveStudent(String realname) throws Exception {
    studentMapper.saveStudent(student);
    if (student.getRealname().equals("小明")) {
        throw new Exception("该学生已存在");
    }
}

// 方式二：改抛运行时异常
throw new RuntimeException("该用户已存在");
```
**规则**：
- MUST 在 `@Transactional` 方法中抛出受检异常（`Exception` 及其非 `RuntimeException` 子类）且期望回滚时，显式声明 `rollbackFor = Exception.class`。
- MUST NOT 假设「抛异常就一定会回滚」；未配置 `rollbackFor` 时只有 `RuntimeException` 与 `Error` 会触发回滚。
- SHOULD 优先声明 `rollbackFor` 而不是修改业务异常类型，因为异常类型常常由外部契约固定、不可随意变更。
**原文依据**：第 19 讲·案例 1，`TransactionInterceptor#invokeWithinTransaction` 捕获异常后调用 `completeTransactionAfterThrowing`，其中 `txInfo.transactionAttribute.rollbackOn(ex)` 决定是否回滚；未配置 `rollbackFor` 时 `RuleBasedTransactionAttribute.rollbackOn` 中 `winner == null`，落到父类 `DefaultTransactionAttribute.rollbackOn`，其实现为 `return (ex instanceof RuntimeException || ex instanceof Error);`，因此 `Exception` 不回滚。
**例外/边界**：原文提到事务方法在创建过程中会被 `CglibAopProxy` 代理，事务拦截器是 `TransactionInterceptor`；`rollbackOn` 的判断分两个层级，先按 `rollbackRules`（即 `rollbackFor` / `noRollbackFor` 配置）与当前异常做深度比较，找不到规则才落到父类 `DefaultTransactionAttribute` 的默认判定。原文未涉及 `noRollbackFor` 的具体用法，也未给出「对 `Exception` 回滚但排除 `RuntimeException`」的实现（该问题被留作思考题）；原文明确说明 `rollbackFor` 的匹配规则是「当前捕获的异常可能是回滚异常继承体系中的一员」，即配置异常类型及其子类都会命中。

### 2.2 事务方法不是 public
**症状**：`@Transactional` 明明加在方法上，异常抛出后数据仍然落库，事务完全不生效，且没有任何报错。机械特征：被 `@Transactional` 标注的方法修饰符是 `private`（或 `protected`、包级私有），而非 `public`。
**错误写法**：
```java
@Service
public class StudentService {
    @Transactional
    private void doSaveStudent(Student student) throws Exception {   // 非 public，注解失效
        studentMapper.saveStudent(student);
        if (student.getRealname().equals("小明")) {
            throw new RuntimeException("该用户已存在");
        }
    }
}
```
**正确写法**：
```java
@Service
public class StudentService {
    @Autowired
    private StudentService studentService;   // 通过代理对象调用

    public void saveStudent(String realname) throws Exception {
        Student student = new Student();
        student.setRealname(realname);
        studentService.doSaveStudent(student);   // 不能 this.doSaveStudent(...)
    }

    @Transactional
    public void doSaveStudent(Student student) throws Exception {   // public
        studentMapper.saveStudent(student);
        if (student.getRealname().equals("小明")) {
            throw new RuntimeException("该学生已存在");
        }
    }
}
```
**规则**：
- MUST 把需要事务支持的方法声明为 `public`；`private` / `protected` / 包级私有方法上的 `@Transactional` 一律不生效。
- MUST 从事务方法外部、经由 Spring AOP 代理对象调用事务方法，MUST NOT 通过 `this` 调用或类内部直接调用同类的事务方法。
- SHOULD 在拆分方法后重新确认事务边界：事务注解应放在真正被外部调用、且被代理的 public 方法上。
**原文依据**：第 19 讲·案例 2，`AbstractAutoProxyCreator#postProcessAfterInitialization` → `AopUtils#canApply` → `AnnotationTransactionAttributeSource#getTransactionAttribute` → `computeTransactionAttribute` 中的 `allowPublicMethodsOnly() && !Modifier.isPublic(method.getModifiers())` 为真时直接 `return null`；其中 `publicMethodsOnly` 默认为 `true`（`AnnotationTransactionAttributeSource()` 构造器调用 `this(true)`），`Modifier.isPublic` 为 `(mod & PUBLIC) != 0`，所以只有 `public` 方法才会被 Spring 处理。
**例外/边界**：原文指出「调用加了事务注解的方法，必须是调用被 Spring AOP 代理过的方法」，即内部调用 / `this` 调用同样会失效；原文的示例配置类通过 `@EnableTransactionManagement` 开启注解式事务、通过 `@EnableAspectJAutoProxy(proxyTargetClass = true, exposeProxy = true)` 开启代理，但原文未把「缺少上述开启配置」单独列为错误案例，也未展开 `final` 方法、非 Spring 管理 Bean 等其他事务失效场景。

## 三、事务（下）

### 3.1 嵌套事务回滚错误（内层异常拖垮外层）
**症状**：内层事务抛出的异常已被外层 `try/catch` 捕获并打印，最终仍然整体回滚，并额外抛出 `org.springframework.transaction.UnexpectedRollbackException: Transaction rolled back because it has been marked as rollback-only`。机械特征：外层方法与内层方法都标了 `@Transactional`，内层方法**未指定** `propagation`（即使用默认 `REQUIRED`），外层调用内层并 `catch (Exception e)`。
**错误写法**：
```java
// 外层
@Transactional(rollbackFor = Exception.class)
public void saveStudent(String realname) throws Exception {
    studentService.doSaveStudent(student);
    try {
        courseService.regCourse(student.getId());   // 期望只回滚内层
    } catch (Exception e) {
        e.printStackTrace();
    }
}

// 内层：默认 REQUIRED，加入外层同一事务
@Transactional(rollbackFor = Exception.class)
public void regCourse(int studentId) throws Exception {
    studentCourseMapper.saveStudentCourse(studentId, 1);
    courseMapper.addCourseNumber(1);
    throw new Exception("注册失败");
}
```
**正确写法**：
```java
// 内层改为开启独立事务，独立回滚
@Transactional(rollbackFor = Exception.class, propagation = Propagation.REQUIRES_NEW)
public void regCourse(int studentId) throws Exception {
    studentCourseMapper.saveStudentCourse(studentId, 1);
    courseMapper.addCourseNumber(1);
    throw new Exception("注册失败");
}
```
**规则**：
- MUST 在「内层失败但外层必须成功」的场景下，为内层方法显式声明 `propagation = Propagation.REQUIRES_NEW`，使其拥有独立事务、独立回滚。
- MUST NOT 在外层已开启事务时，依赖 `try/catch` 捕获内层异常来实现「局部回滚」；默认 `REQUIRED` 下内外共用同一事务，内层回滚会把外层一并标记为 `rollback-only`。
- MUST NOT 吞掉异常后继续走外层提交路径，否则会得到 `UnexpectedRollbackException`。
- SHOULD 明确每个事务方法的 `propagation` 取值，而不是依赖默认值 `REQUIRED`。
**原文依据**：第 20 讲·案例 1，`propagation` 共 7 种（`REQUIRED`、`SUPPORTS`、`MANDATORY`、`REQUIRES_NEW`、`NOT_SUPPORTED`、`NEVER`、`NESTED`），默认 `REQUIRED` 表示「有事务则加入，无事务则新建」，因此内外层处于同一事务；内层异常经 `completeTransactionAfterThrowing` 判定需回滚后进入 `AbstractPlatformTransactionManager#processRollback`，因不是新事务、无保存点，走到「处于一个更大的事务中」分支，`isGlobalRollbackOnParticipationFailure()` 默认 `true`，于是执行 `doSetRollbackOnly()` → `DataSourceTransactionObject#setRollbackOnly()` 打上 `rollback-only` 标记；外层提交时 `commit()` 中 `!shouldCommitOnGlobalRollbackOnly() && defStatus.isGlobalRollbackOnly()` 成立（`shouldCommitOnGlobalRollbackOnly()` 默认 `false`），转去 `processRollback(defStatus, true)` 并抛出 `UnexpectedRollbackException`。
**例外/边界**：原文提到 `processRollback` 会区分「是否有保存点（`status.hasSavepoint()` → `rollbackToHeldSavepoint()`）」「是否为新事务（`status.isNewTransaction()` → `doRollback()`）」「是否处于更大事务中（`isGlobalRollbackOnParticipationFailure()` 默认 `true` → `doSetRollbackOnly()`）」三种情况，并说明 `REQUIRES_NEW` 之所以能独立回滚，正是因为 `createTransactionIfNecessary()` 创建了新事务、`status.isNewTransaction()` 返回 `true` 而走 `doRollback()` 分支；但原文未给出 `NESTED` 配合 savepoint 的完整示例，也未讨论 `isFailEarlyOnGlobalRollbackOnly()`、`isLocalRollbackOnly()` 在其他传播属性组合下的行为差异。

### 3.2 多数据源切换失效
**症状**：一个事务里需要同时写两个库，结果仍然只连到默认数据源（或切换不生效、连错库）。机械特征：项目里使用 `AbstractRoutingDataSource` 做动态数据源，但切换数据源的 AOP 切面没有标注 `@Order`，或 `@Order` 的值大于事务切面的值。
**错误写法**：
```java
@Aspect
@Service
public class DataSourceSwitch {   // 未指定 @Order，优先级低于事务切面
    @Around("execution(* ...CardService.*(..))")
    public void around(ProceedingJoinPoint point) throws Throwable {
        // 切换数据源的逻辑在事务开启之后才执行，连接已按默认数据源获取
    }
}
```
**正确写法**：
```java
@Aspect
@Service
@Order(1)   // 必须小于事务 AOP 切面的 Order，优先级更高
public class DataSourceSwitch {
    @Around("execution(* ...CardService.*(..))")
    public void around(ProceedingJoinPoint point) throws Throwable {
        Method method = ((MethodSignature) point.getSignature()).getMethod();
        if (method.isAnnotationPresent(DataSource.class)) {
            MyDataSource.setDataSource(method.getAnnotation(DataSource.class).value());
        }
        point.proceed();
        MyDataSource.clearDataSource();   // 用完必须清理 ThreadLocal
    }
}

@Transactional(propagation = Propagation.REQUIRES_NEW)
@DataSource(DataSource.card)
public void createCard(int studentId) throws Exception { ... }
```
**规则**：
- MUST 让动态数据源切换的 AOP 切面 `@Order` 值小于事务 AOP 切面的值（原文示例为 `@Order(1)`），使数据源切换先于事务开启执行。
- MUST 在事务方法上使用 `propagation = Propagation.REQUIRES_NEW` 访问另一个数据源，使新数据源的连接在新事务中获取。
- MUST 通过继承 `AbstractRoutingDataSource` 并覆写 `determineCurrentLookupKey()` 返回 `lookupKey`，由 `resolvedDataSources` 映射到目标 `DataSource`；并 `setTargetDataSources(map)`、`setDefaultTargetDataSource(...)`。
- MUST 让 `DataSourceTransactionManager` 注入的是这个路由数据源（原文中路由数据源的 Bean 名仍为 `dataSource`，具体数据源改名为 `dataSourceCore`、`dataSourceCard`），而不是注入某一个具体数据源。
- MUST 在切换完成后清理保存 `lookupKey` 的 `ThreadLocal`（`clearDataSource()`），避免线程复用导致的数据源串用。
- SHOULD 用自定义注解（原文为 `@DataSource`，取值 `core` / `card`）在 Service 方法上声明目标数据源，而不是在业务代码里散落切换逻辑。
**原文依据**：第 20 讲·案例 2，`AbstractRoutingDataSource` 相当于 `DataSource` 的路由中介，`afterPropertiesSet()` 把 `targetDataSources` 初始化进 `resolvedDataSources`，`getConnection()` 调用 `determineTargetDataSource()` 并用 `determineCurrentLookupKey()` 的返回值查表；原文明确「这个 Order 值一定要比事务的 AOP 切面的值小，这样可以获得更高的优先级，否则自动切换数据源将会失效」；并说明 `DataSourceTransactionManager.doBegin()` 通过 `obtainDataSource().getConnection()` 与 `AbstractRoutingDataSource.getConnection()` 衔接，`@Transactional(propagation = Propagation.REQUIRES_NEW)` 是案例最终生效的写法。
**例外/边界**：原文的切换切面通过 `@Around("execution(* ...CardService.*(..))")` 只拦截 `CardService`，并用自定义注解 `@DataSource`（内含 `core`、`card` 两个常量，`@Target` 同时支持 `TYPE` 与 `METHOD`）标注在 Service 方法上；原文指出 `AbstractRoutingDataSource` 还有 `lenientFallback`、`dataSourceLookup`、`resolvedDefaultDataSource` 等属性，但未展开其调优；原文亦未涉及分布式事务 / 两阶段提交，案例本质是「两个独立数据源各自提交」，原文在思考题中仅提出「若改用默认传播声明行不行」的问题，未给出答案。

## 自查清单
- [ ] 读写 Redis 的双方使用同一 Template，且 `keySerializer`、`valueSerializer`、`hashKeySerializer`、`hashValueSerializer` 逐一对应一致。
- [ ] 引入 Spring Data Cassandra 时显式配置一致性级别（多节点、备份数大于 1 时用 `LOCAL_QUORUM`，不依赖默认的 `LOCAL_ONE`）。
- [ ] 新增任一 Spring Data 模块时逐项核对默认配置，不以「启动无报错」作为默认值可用的依据。
- [ ] 继承 Spring Data 抽象配置类自定义 Session 类 Bean 时，`@Bean` 方法名与父类保持一致（如 `cassandraSession()`），并确认启动日志中 Session Bean 只创建一次。
- [ ] `@Transactional` 方法中抛出受检异常（`Exception`）时，已显式声明 `rollbackFor = Exception.class`；未配置 `rollbackFor` 时不得假设 `Exception` 会回滚。
- [ ] 所有需要事务支持的方法均为 `public`；`private` / `protected` / 包级私有方法上没有 `@Transactional`。
- [ ] 事务方法经由 Spring AOP 代理对象调用，没有出现 `this` 调用或同类内部直接调用。
- [ ] 每个嵌套调用的事务方法都显式声明了 `propagation`；需要「内层回滚、外层成功」时使用 `Propagation.REQUIRES_NEW`。
- [ ] 没有用 `try/catch` 吞掉内层事务异常后继续外层提交（避免 `UnexpectedRollbackException` / `rollback-only`）。
- [ ] 动态数据源切换切面的 `@Order` 值小于事务切面（如 `@Order(1)`），且跨库操作使用 `Propagation.REQUIRES_NEW`。
- [ ] `AbstractRoutingDataSource` 子类覆写了 `determineCurrentLookupKey()`，并在切换后清理 `ThreadLocal`。
