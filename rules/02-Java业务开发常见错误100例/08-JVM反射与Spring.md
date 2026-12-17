# 分册 02-08：JVM / 反射注解泛型 / Spring 框架

> 来源：《Java 业务开发常见错误 100 例》第 17–20 讲。本册是 [AGENT.md](../../AGENT.md) 的分册之一。
> 规则词义：`MUST` = 必须，`MUST NOT` = 禁止，`SHOULD` = 建议。

## 一、JVM 与内存

### 1.1 索引/缓存让同一份业务对象在内存中出现多份
**症状**：做"用户名自动补全"这类前缀检索时，用 `ConcurrentHashMap<String, List<UserDTO>>` 存索引，对每个用户名的前 1..N 位分别 `computeIfAbsent(...).add(new UserDTO(name))`——每个前缀都 `new` 一份相同对象；对象还带 10K 级别的 `payload` 字段。
**错误写法**：
```java
// 1 万个用户，每个用户名长度 6：产生 6 万个 UserDTO
for (UserEntity u : userRepository.findAll()) {
    for (int i = 0; i < u.getName().length(); i++) {
        String key = u.getName().substring(0, i + 1);
        autoCompleteIndex.computeIfAbsent(key, s -> new ArrayList<>())
                .add(new UserDTO(u.getName()));   // 同一个用户被 new 了 N 次
    }
}
```
**正确写法**：
```java
// 先按业务唯一键（name）去重成一份，再让多个 Key 复用同一实例
HashSet<UserDTO> cache = userRepository.findAll().stream()
        .map(u -> new UserDTO(u.getName()))
        .collect(Collectors.toCollection(HashSet::new));
cache.forEach(dto -> {
    for (int i = 0; i < dto.getName().length(); i++) {
        String key = dto.getName().substring(0, i + 1);
        autoCompleteIndex.computeIfAbsent(key, s -> new ArrayList<>()).add(dto);
    }
});
```
**规则**：
- MUST 在构建缓存/索引前先按业务唯一键去重，让多个 Key 指向**同一个对象实例**。
- MUST NOT 在循环里为同一个业务实体反复 `new` 出内容相同的对象放入缓存。
- MUST 在 `@PostConstruct` 之类启动期做全量缓存时，先估算 `条目数 × 单对象大小`，必要时先做堆 Dump 实测再上线。
- SHOULD 让缓存中的对象只保留必要字段，不把与检索无关的大字段（如 `payload`）带进缓存。
**原文依据**：第 17 讲，1 万个用户因前缀索引膨胀成 6 万个 `UserDTO`、占用约 1.2GB 堆并抛 `OutOfMemoryError: Java heap space`，改用 `HashSet` 后只剩 9945 份、不到 200M。
**例外/边界**：原文未涉及 `ThreadLocal` 未清理导致的内存泄漏。

### 1.2 容量评估：一份数据进内存不等于一份
**症状**：数据库里 100M 的导出数据，用 1GB 堆做导出却 OOM；只按"库里多大、内存就多大"做容量评估。
**错误写法**：
```java
// 认为 DB 里 100M，堆里也只要 100M，于是给 1GB 堆直接全量导出
List<UserEntity> all = userRepository.findAll();
```
**正确写法**：
```java
// 按 2~4 倍（JDBC/MyBatis 一份 + 领域模型/DTO 转换各一份）估算，并做堆 Dump 实测
int batch = 1000;
for (int page = 0; ; page++) {
    List<UserEntity> rows = userRepository.findPage(page, batch);
    if (rows.isEmpty()) break;
    exportToFile(rows.stream().map(this::toDto).collect(Collectors.toList()));
}
```
**规则**：
- MUST 在做容量评估时按"数据在内存中不止一份"估算：DB 100M → Java 数据结构约 200M → JDBC/MyBatis 等框架再加载一份 → 领域模型/DTO 转换又一份，合计可达 4 倍。
- MUST 对缓存、文件上传下载、导出这类大内存逻辑实际做一次 Dump 验证，MUST NOT 只做假设。
- SHOULD 用分页/流式处理替代一次性全量加载。
**原文依据**：第 17 讲，库中 100M 的数据最终占用 200M×4=800M，1GB 堆无法完成导出。
**例外/边界**：原文未涉及具体的堆参数取值（`-Xmx`/`-Xss`/`-XX:MaxMetaspaceSize`）。

### 1.3 WeakHashMap 的 Value 强引用 Key，Entry 无法回收
**症状**：为防缓存 OOM 改用 `WeakHashMap`，但 Value 持有 Key 对象（`UserProfile` 里有 `User user` 字段）；日志里 `cache.size()` 恒为 2000000，手动 GC 也不降；加大到 1000 万后抛 `OutOfMemoryError: GC overhead limit exceeded`。
**错误写法**：
```java
private Map<User, UserProfile> cache = new WeakHashMap<>();
User user = new User(userName + i);
cache.put(user, new UserProfile(user, "location" + i));  // Value 强引用 Key
```
**正确写法**：
```java
private Map<User, WeakReference<UserProfile>> cache2 = new WeakHashMap<>();
cache2.put(user, new WeakReference<>(new UserProfile(user, "location" + i)));
// 或让 Value 不再引用 Key 实例：new UserProfile(new User(user.getName()), "location" + i)
```
**规则**：
- MUST NOT 认为"用了 `WeakHashMap` 就不会 OOM"；使用前必须检查 Value 是否直接或间接强引用 Key。
- MUST 让 Value 用 `WeakReference` 包装，或让 Value 不持有 Key 实例。
- SHOULD 用 Spring 的 `ConcurrentReferenceHashMap` 做缓存：Key/Value 可同时被软引用或弱引用包装，线程安全且性能更好。
- MUST NOT 把无上限增长的容器当缓存使用。
**原文依据**：第 17 讲，`WeakHashMap.Entry` 继承 `WeakReference` 且只在 `get/put/size` 触发的 `expungeStaleEntries()` 中清理，Value 强引用 Key 时 Key 永远不会被回收。
**例外/边界**：软引用与弱引用哪种更适合做缓存，原文只在思考题中提问、未给结论。

### 1.4 无界队列与无上限线程池导致堆 OOM
**症状**：线程池用无界队列（未指定容量的 `LinkedBlockingQueue`）或 `Executors` 工厂方法，任务积压或线程无限创建，最终堆 OOM。
**错误写法**：
```java
ExecutorService pool = Executors.newFixedThreadPool(8);          // 无界队列
ExecutorService cached = Executors.newCachedThreadPool();        // 线程数无上限
```
**正确写法**：
```java
ExecutorService pool = new ThreadPoolExecutor(8, 16, 60, TimeUnit.SECONDS,
        new ArrayBlockingQueue<>(1000),                       // 有界队列
        new ThreadFactoryBuilder().setNameFormat("export-%d").build(),
        new ThreadPoolExecutor.CallerRunsPolicy());           // 明确拒绝策略
```
**规则**：
- MUST NOT 使用无界队列承载业务任务；MUST 给队列设置容量并明确拒绝策略。
- MUST NOT 使用没有最大线程数限制的线程池。
- MUST 把线程池的大小、队列容量、拒绝策略当作容量参数显式配置。
**原文依据**：第 17 讲，回顾第 3 讲的两类 OOM——无界队列导致的堆 OOM、无最大线程数限制的线程池导致无限创建线程的 OOM。
**例外/边界**：原文未涉及队列容量与线程数的具体取值。

### 1.5 HTTP 头缓冲参数被配成超大值，每个请求都吃大内存
**症状**：`server.max-http-header-size=10000000`；日志出现 `Failed to complete processing of a request` + `OutOfMemoryError: Java heap space`；MAT 打开 Dump 见接近 1.7GB 的 `byte[]`，引用来自 `http-nio-*-exec-*` 工作线程，约 100 个线程各持两个约 10M 数组（`Http11InputBuffer` 10008192 字节、`Http11OutputBuffer` 10000000 字节）。
**错误写法**：
```properties
# 为规避 IllegalArgumentException: Request header is too large，随手改成一个超大值
server.max-http-header-size=10000000
```
**正确写法**：
```properties
# 按实际需求设置并预留 2~5 倍余量
server.max-http-header-size=20000
```
**规则**：
- MUST NOT 用"配一个超大值"的方式消除 `Request header is too large`；MUST 先定位是哪个请求头过大。
- MUST 按实际需求设置限制类参数，并预留 2 到 5 倍的量；MUST 认识到限制类参数背后就是资源占用。
- MUST 知道 `Http11InputBuffer` 按 `headerBufferSize + readBuffer`（readBuffer 默认 8192 字节）分配，`Http11OutputBuffer` 按 `headerBufferSize` 分配，每个请求都要付这份内存。
**原文依据**：第 17 讲，该配置让每个请求的 Request 与 Response 各占约 10M，并发一上来就把 2GB 堆撑爆；改为 20000 后压测各项指标稳定。
**例外/边界**：原文未涉及其他 Tomcat 参数（如 `max-http-form-post-size`）的取值。

### 1.6 没有留下 OOM 现场、不区分 OOM 类型
**症状**：线上 OOM 后没有 GC 日志、没有堆 Dump，只能靠猜；把堆、栈、元空间、直接内存、`GC overhead limit exceeded` 混为一谈。
**错误写法**：
```
# 只配了堆大小，出事后没有第一现场
-Xmx2g
```
**正确写法**：
```
-XX:+HeapDumpOnOutOfMemoryError -XX:HeapDumpPath=. -XX:+PrintGCDateStamps -XX:+PrintGCDetails \
-Xloggc:gc.log -XX:+UseGCLogFileRotation -XX:NumberOfGCLogFiles=10 -XX:GCLogFileSize=100M
```
**规则**：
- MUST 为生产系统启用详细 GC 日志，并开启 `-XX:+HeapDumpOnOutOfMemoryError` 保留第一现场（JDK8 用上述参数组合）。
- MUST 先按异常信息区分 OOM 类型（堆 / 栈 / 元空间 / 直接内存 / `GC overhead limit exceeded`），再选工具：`jstat` 观察内存与 GC、`jmap` 看对象占用排行、堆 Dump 用 MAT 打开。
- MUST 知道绝大多数（约 90%）OOM 是堆 OOM，堆 Dump 一般能直接定位。
**原文依据**：第 17 讲重点回顾，建议为生产系统配置 GC 日志与 `HeapDumpOnOutOfMemoryError`，并用 `jstat`/`jmap`/MAT 定位内存区块与类型。
**例外/边界**：原文未涉及 `-Xss`、`-XX:MaxMetaspaceSize` 的取值；元空间 OOM 仅在思考题中以 `GroovyShell.evaluate` 重复产生大量类、增加 Metaspace GC 负担为例提及，原文未给解决方案；`ThreadLocal` 未清理导致的内存泄漏原文未涉及。

## 二、反射、注解与泛型

### 2.1 以为反射调用方法按传参决定重载
**症状**：类里同时有 `age(int)` 与 `age(Integer)` 重载；用 `getDeclaredMethod("age", Integer.TYPE).invoke(this, Integer.valueOf("36"))` 调用却走进 `int` 版本（日志 `int age = 36`）。
**错误写法**：
```java
getClass().getDeclaredMethod("age", Integer.TYPE).invoke(this, Integer.valueOf("36")); // 走 int
```
**正确写法**：
```java
getClass().getDeclaredMethod("age", Integer.class).invoke(this, Integer.valueOf("36")); // 走 Integer
getClass().getDeclaredMethod("age", Integer.class).invoke(this, 36);                    // 仍走 Integer
```
**规则**：
- MUST 用"方法名 + 参数类型"确定要反射调用的方法：`Integer.TYPE` 代表 `int`，`Integer.class` 代表包装类型 `Integer`。
- MUST NOT 认为反射会像直接调用那样按运行时实参选择重载。
- MUST 在类中出现基本类型与包装类型同名重载时显式区分，SHOULD 直接避免这种重载设计。
**原文依据**：第 18 讲，反射调用方法是以 `getDeclaredMethod` 传入的方法名和参数类型来确定重载的，与调用时传什么实参无关。
**例外/边界**：原文未涉及 `setAccessible(true)` 的访问控制问题。

### 2.2 泛型擦除产生桥接方法 + 未真正重写，反射遍历方法时重复调用
**症状**：父类 `Parent<T>` 的 `setValue(T value)` 在子类里被"重写"，反射 `getMethods()` 过滤 `setValue` 后逐个 `invoke`，父类方法被调用两次、计数器变 2；指定 `extends Parent<String>` 并加 `@Override` 后，`getDeclaredMethods()` 仍返回两个 `setValue`（`String`/`Object`）。
**错误写法**：
```java
class Child1 extends Parent {                 // 未指定泛型参数
    public void setValue(String value) {      // 擦除后父类方法是 setValue(Object)，这不是重写
        System.out.println("Child1.setValue called");
        super.setValue(value);
    }
}
Arrays.stream(child1.getClass().getMethods())
        .filter(m -> m.getName().equals("setValue"))
        .forEach(m -> { /* invoke：父类 + 子类两个方法都被调用 */ });
```
**正确写法**：
```java
class Child2 extends Parent<String> {         // 显式指定泛型参数
    @Override                                 // 让编译器校验重写
    public void setValue(String value) {
        System.out.println("Child2.setValue called");
        super.setValue(value);
    }
}
Arrays.stream(child2.getClass().getDeclaredMethods())
        .filter(m -> m.getName().equals("setValue") && !m.isBridge())  // 过滤桥接方法
        .findFirst().ifPresent(m -> { /* invoke 唯一一次 */ });
```
**规则**：
- MUST 继承泛型父类时显式指定类型参数（`extends Parent<String>`），MUST 重写方法时加 `@Override`。
- MUST 反射遍历方法清单时用 `!method.isBridge()` 过滤泛型擦除生成的桥接方法。
- MUST 区分 `getMethods()`（含父类的 public 方法）与 `getDeclaredMethods()`（只含当前类的方法）；`getXXX` 与 `getDeclaredXXX` 在 Methods/Fields/Constructors/Annotations 上都有差异，MUST 逐项确认。
- SHOULD 用 `findFirst().ifPresent(...)` 而非 `forEach` 处理"只应匹配 0 或 1 项"的场景；SHOULD 用 `javap -c` 或 jclasslib 确认编译器生成的方法（`public + synthetic + bridge`）。
**原文依据**：第 18 讲，`Child1` 未指定泛型且无 `@Override` 导致重写失败，`Child2` 编译后由编译器生成入参为 `Object` 的桥接方法，反射不识别 `isBridge` 就会重复调用。
**例外/边界**：原文未涉及 `getDeclaredFields` 与继承字段（沿继承链查找父类私有字段）、`setAccessible`、`getGenericSuperclass` / `TypeReference` 等泛型信息保留方案。

### 2.3 以为注解会随类与方法一起继承
**症状**：父类标了 `@MyAnnotation("Class")`、父类 `foo()` 标了 `@MyAnnotation("Method")`；子类继承并重写 `foo()` 后，`getAnnotation(...)` 与 `getMethod("foo").getAnnotation(...)` 都取不到值；给注解加 `@Inherited` 后类注解能取到，**方法注解依然取不到**。
**错误写法**：
```java
@Target({ElementType.METHOD, ElementType.TYPE})
@Retention(RetentionPolicy.RUNTIME)
public @interface MyAnnotation { String value(); }   // 未加 @Inherited

String v = child.getClass().getMethod("foo").getAnnotation(MyAnnotation.class).value(); // NPE / 取不到
```
**正确写法**：
```java
@Target({ElementType.METHOD, ElementType.TYPE})
@Retention(RetentionPolicy.RUNTIME)
@Inherited                                            // 只对类上的注解生效
public @interface MyAnnotation { String value(); }

String v = AnnotatedElementUtils
        .findMergedAnnotation(child.getClass().getMethod("foo"), MyAnnotation.class).value();
```
**规则**：
- MUST 自定义注解时显式声明 `@Retention(RetentionPolicy.RUNTIME)`（否则运行时取不到）与 `@Target`；需要"类注解被继承"时加 `@Inherited`。
- MUST NOT 假设子类能自动继承父类方法上的注解，或能继承接口上的注解。
- MUST 需要沿继承链（父类、接口、父类方法、接口方法）查找注解时使用 Spring 的 `AnnotatedElementUtils.findMergedAnnotation(...)`，它能处理桥接方法；MUST 注意 `findXXX` 与 `getXXX` 方法的语义差别。
**原文依据**：第 18 讲，`@Inherited` 只能实现类上的注解继承，方法上的注解需要用 `AnnotatedElementUtils.findMergedAnnotation` 沿继承链查找。
**例外/边界**：`@Service`/`@Controller` 这类 Spring 注解是否支持继承，原文只在思考题中提问、未给结论。

### 2.4 假设反射看到的类结构等于源码
**症状**：反射拿到的方法数、方法签名与源码不一致（合成/桥接方法），或引入 AspectJ 等编译期增强后元数据与源码有差异。
**错误写法**：
```java
// 直接按源码印象取第一个方法并调用，不做任何校验
Method m = clazz.getDeclaredMethods()[0];
m.invoke(target, args);
```
**正确写法**：
```java
// 反射中多写断言，遇到非预期直接抛异常
Method m = Arrays.stream(clazz.getDeclaredMethods())
        .filter(x -> x.getName().equals("setValue") && !x.isBridge())
        .findFirst()
        .orElseThrow(() -> new IllegalStateException("setValue not found: " + clazz));
```
**规则**：
- MUST 在反射代码中多写断言，遇到非预期情况直接抛异常，MUST NOT 静默降级。
- MUST NOT 假设编译后的代码与源码完全一致（编译器优化、桥接/合成方法、编译期增强框架都会改变元数据）。
**原文依据**：第 18 讲结尾，"编译后的代码和原始代码并不完全一致……你可以在反射中多写断言，遇到非预期的情况直接抛异常"。
**例外/边界**：原文未涉及具体断言库与 `setAccessible` 细节。

## 三、Spring IoC 与 AOP

### 3.1 有状态的父类被子类标成 Bean，单例导致内存泄漏
**症状**：抽象父类 `SayService` 持有 `List<String> data = new ArrayList<>()`，`say()` 每次 `add` 一个 100 万字符的字符串；子类 `SayHello`/`SayBye` 直接标了 `@Service`；两次请求打印同一对象（`SayBye@4c0bfe9e`）且 `size` 从 1 涨到 2，持续调用必然 OOM。
**错误写法**：
```java
public abstract class SayService {
    List<String> data = new ArrayList<>();          // 有状态
    public void say() { data.add(...); }
}
@Service public class SayHello extends SayService { }   // 默认单例，状态被共享
```
**正确写法**：
```java
public abstract class SayService {
    public void say() {
        List<String> data = new ArrayList<>();      // 状态收敛为方法局部变量
        data.add(...);
    }
}
// 或确实需要有状态时，显式声明多例（注入到单例 Bean 时还需 proxyMode，见 3.2）
@Scope(value = ConfigurableBeanFactory.SCOPE_PROTOTYPE)
@Service public class SayHello extends SayService { }
```
**规则**：
- MUST 在给类标 `@Service`/`@Component`/`@Repository` 之前，评估该类**及其父类**是否有状态；有状态就设成 prototype 或改成无状态。
- MUST NOT 让单例 Bean 持有随调用次数增长的可变集合。
- MUST 记住 Spring 创建的 Bean 默认是单例的，且单例 Bean 在容器启动时就完成一次性初始化。
**原文依据**：第 19 讲，架构师把基类设计为有状态、子类又标了 `@Service`，导致内存泄漏；`@Autowired List<SayService>` 注入后每次调用同一实例。
**例外/边界**：原文未涉及 `request`/`session` 等其他 Scope 的细节。

### 3.2 单例 Bean 注入 prototype Bean：只加 @Scope 不生效
**症状**：给 `SayHello`/`SayBye` 加了 `@Scope(value = ConfigurableBeanFactory.SCOPE_PROTOTYPE)` 后仍泄漏，第二次调用的对象 hash 与第一次完全相同（`SayBye@4c0bfe9e`）。
**错误写法**：
```java
@Scope(value = ConfigurableBeanFactory.SCOPE_PROTOTYPE)   // 单例 Controller 只在启动时注入一次
@Service public class SayHello extends SayService { }
```
**正确写法**：
```java
@Scope(value = ConfigurableBeanFactory.SCOPE_PROTOTYPE, proxyMode = ScopedProxyMode.TARGET_CLASS)
@Service public class SayHello extends SayService { }

// 或者每次显式从容器取
@Autowired private ApplicationContext applicationContext;
applicationContext.getBeansOfType(SayService.class).values().forEach(SayService::say);
```
**规则**：
- MUST 为单例 Bean 注入 prototype Bean 时设置 `proxyMode = ScopedProxyMode.TARGET_CLASS`，通过代理注入，prototype 才真正生效。
- MUST 知道 `@RestController` = `@Controller` + `@ResponseBody`，而 `@Controller` 标了 `@Component`，所以 Controller 本身也是（单例）Bean。
- SHOULD 用 `ApplicationContext.getBeansOfType(...)` 作为替代方案，每次从容器取新实例。
**原文依据**：第 19 讲，单例的 Bean 在容器启动时一次性完成注入，仅改 Scope 属性无效，必须让 Service 以代理方式注入。
**例外/边界**：原文未涉及 `@Lookup`、`ObjectProvider`，也未涉及 `@Autowired`/`@Inject`/`@Resource` 的区别与构造器注入的取舍（后者仅在思考题中提出）。

### 3.3 切面顺序不确定 + 切面吞异常，导致声明式事务失效
**症状**：自定义监控切面 `MetricsAspect` 未设优先级（默认最低），`@Transactional` 与 `@Metrics(ignoreException = true)` 同标在 `createUser` 上；上线后回滚失效，名为 `test` 的用户确实被写入——切面出操作先执行吃掉了异常，`TransactionAspectSupport.invokeWithinTransaction` 捕获不到。
**错误写法**：
```java
@Aspect @Component
public class MetricsAspect {                 // 未指定 @Order，与事务切面同为最低优先级
    @Around("controllerBean() || withMetricsAnnotation()")
    public Object metrics(ProceedingJoinPoint pjp) throws Throwable {
        try { return pjp.proceed(); }
        catch (Exception ex) {
            if (metrics.ignoreException()) return getDefaultValue(signature.getReturnType()); // 吞掉异常
            throw ex;
        }
    }
}
```
**正确写法**：
```java
@Aspect @Component
@Order(Ordered.HIGHEST_PRECEDENCE)           // 最先执行入操作、最后执行出操作
public class MetricsAspect {
    @Around("controllerBean() || withMetricsAnnotation()")
    public Object metrics(ProceedingJoinPoint pjp) throws Throwable {
        try { return pjp.proceed(); }
        catch (Exception ex) { throw ex; }   // 记录后必须原样抛出，保证事务能回滚
    }
}
```
**规则**：
- MUST 用 `@Order`/`Ordered` 为自定义切面明确优先级；MUST NOT 让自定义切面与 Spring 事务切面停留在同一默认优先级。
- MUST NOT 在切面中吞掉业务异常；需要"忽略异常返回默认值"时必须确认调用链上没有依赖该异常的事务语义。
- MUST 记住切面顺序：入操作（Around 前半段、`@Before`）优先级越高越先执行；出操作（Around 后半段、`@After`/`@AfterReturning`/`@AfterThrowing`）优先级越低越先执行；同一切面 Around 先于 After/Before。
- MUST 记住 `@Order` 的值越小优先级越高，默认值为 `Ordered.LOWEST_PRECEDENCE`（`Integer.MAX_VALUE`）。
- MUST 为一组同类型 Bean 明确顺序（如 `@Autowired List<SayService>` 的注入顺序），顺序不确定时不要依赖它。
**原文依据**：第 19 讲，`MetricsAspect` 与事务切面同为最低优先级，出操作先执行捕获了异常，事务因此无法回滚；设 `@Order(Ordered.HIGHEST_PRECEDENCE)` 后恢复回滚。
**例外/边界**：同类内部方法自调用（self-invocation）导致 `@Transactional` 失效，原文只提示回顾第 6 讲、本讲未展开；`@Async` 失效原文未涉及。

### 3.4 从方法上取类级注解取不到，配置看似不生效
**症状**：`@Metrics(logParameters = false, logReturn = false)` 打在 Controller 类上，日志量却没减少；切面里用 `signature.getMethod().getAnnotation(Metrics.class)` 只能拿到方法上的注解。
**错误写法**：
```java
MethodSignature signature = (MethodSignature) pjp.getSignature();
Metrics metrics = signature.getMethod().getAnnotation(Metrics.class);   // 类上的注解取不到
```
**正确写法**：
```java
Metrics metrics = signature.getMethod().getAnnotation(Metrics.class);
if (metrics == null) {                                                   // 回退到声明类
    metrics = signature.getMethod().getDeclaringClass().getAnnotation(Metrics.class);
}
if (metrics == null) {                                                   // 再回退到默认值
    @Metrics final class c {}
    metrics = c.class.getAnnotation(Metrics.class);
}
```
**规则**：
- MUST 在切面中按"方法注解 → 声明类注解 → 默认注解"的顺序取值；MUST NOT 只从方法上取。
- MUST 知道 Spring AOP 的连接点是方法，类上的注解无法直接从方法上获取。
- SHOULD 用 `within(@org.springframework.web.bind.annotation.RestController *)` 这类 within 指示器对整类方法自动切入，用 `@annotation` 匹配标注了注解的方法。
**原文依据**：第 19 讲，`@Metrics` 打在类上时切面取不到，改为"优先从方法获取，取不到再从类获取，再取不到用默认注解"后生效。
**例外/边界**：`execution`/`this`/`target`/`args`/`@target`/`@args` 等指示器的用法原文未涉及（仅列为思考题）。

## 四、Spring 带来的复杂度

### 4.1 只有 Bean 才能被切入：Feign 配了 URL 后切面失效
**症状**：`@Before("within(feign.Client+)")` 在 `@FeignClient(name = "client")` 时能切入 `feign.Client.execute(Request, Options)`；改成带 `url = "http://localhost:45678"` 的 `@FeignClient` 后切面完全失效。
**错误写法**：
```java
@FeignClient(name = "anotherClient", url = "http://localhost:45678")
public interface ClientWithUrl { @GetMapping("/feignaop/server") String api(); }

@Before("within(feign.Client+)")   // 配了 url 后切不到
public void before(JoinPoint pjp) { log.info("... {}", pjp); }
```
**正确写法**：
```java
// 先确认目标是不是 Bean：url 为空时 client 是 LoadBalancerFeignClient（Bean）
// url 非空时 FeignClientFactoryBean.getTarget 取的是它的 delegate —— ApacheHttpClient，不是 Bean
// 因此要么不依赖该切点，要么按需引入依赖让目标成为 Bean（如移除 ribbon 使 ApacheHttpClient 独立成 Bean）
```
**规则**：
- MUST NOT 假设代码里能看到的所有 Spring 类都是 Bean；Spring 只能切入由自己管理的 Bean。
- MUST 在切面不生效时先确认目标对象是否为容器管理的 Bean，并检查自动装配条件（`@ConditionalOnMissingBean(Client.class)`、`@ConditionalOnClass`、`@ConditionalOnMissingClass("com.netflix.loadbalancer.ILoadBalancer")`、`@ConditionalOnProperty("feign.httpclient.enabled")`）。
- MUST 知道 `FeignClientFactoryBean.getTarget()` 在 `url` 非空时执行 `client = ((LoadBalancerFeignClient) client).getDelegate()`，`ApacheHttpClient` 只是 `LoadBalancerFeignClient` 的 delegate。
- SHOULD 通过在构造方法打断点、看 IDE 调用栈，或用 Arthas 分析类是如何被初始化的。
**原文依据**：第 20 讲，`LoadBalancerFeignClient` 是 Bean 而 `ApacheHttpClient` 是 `HttpClientFeignLoadBalancedConfiguration` 的 `@Bean` 方法里 `new` 出来的 delegate，所以定义 URL 后 `within(feign.Client+)` 无法切入。
**例外/边界**：原文未涉及其他 AOP 失效场景。

### 4.2 用 @within 切 Feign 注解切错了对象
**症状**：把切点改成 `@Before("@within(...FeignClient)")` 后 AOP "生效"，但切入的是 `ClientWithUrl.api()` 具体 API 方法，而非通用的 `feign.Client.execute`。
**错误写法**：
```java
@Before("@within(org.springframework.cloud.openfeign.FeignClient)")   // 切到了每个 API 接口方法
public void before(JoinPoint pjp) { log.info("... {}", pjp); }
```
**正确写法**：
```java
// 切"所有 Feign 调用的执行"要切客户端实现类：within(feign.Client+)
// 切"某个 Feign 接口"才用 @within(@FeignClient)；两者语义不同，先想清楚要切什么对象
@Before("within(feign.Client+)")
public void before(JoinPoint pjp) { log.info("... {}", pjp.getArgs()); }
```
**规则**：
- MUST 在写切点前明确"要切的是哪一类对象"：`@FeignClient` 标在 Feign 接口上，`@within(@FeignClient)` 切的是每个 API 接口；`within(feign.Client+)` 切的是客户端实现类的通用执行方法。
- MUST NOT 用切接口注解的方式替代切通用执行逻辑。
**原文依据**：第 20 讲，该同学"没有弄清楚真正希望切的是什么对象"，`@within` 切入的是 `ClientWithUrl.api()`，不符合预期。
**例外/边界**：原文未涉及 `this`/`target`/`args` 等其余指示器。

### 4.3 CGLIB 无法代理 final 类，启动即失败
**症状**：去掉 ribbon 依赖后 `ApacheHttpClient` 成为 Bean，应用启动报 `java.lang.IllegalArgumentException: Cannot subclass final class feign.httpclient.ApacheHttpClient`（栈顶 `org.springframework.cglib.proxy.Enhancer.generateClass`）。
**错误写法**：
```properties
# Spring Boot 2.x 默认 CGLIB（继承式代理），而 ApacheHttpClient 是 final 类
# public final class ApacheHttpClient implements Client { ... }
```
**正确写法**：
```properties
# 切换为 JDK 动态代理（基于接口）
spring.aop.proxy-target-class=false
```
**规则**：
- MUST 知道 Spring 两种动态代理的差异：JDK 动态代理通过反射实现、只支持对实现接口的类代理；CGLIB 通过继承实现、不能代理 `final` 类（Spring Boot 2.x 默认 CGLIB）。
- MUST 在遇到 `Cannot subclass final class ...` 时把 `spring.aop.proxy-target-class` 设为 `false` 切到 JDK 动态代理。
- SHOULD NOT 把需要被代理（切面、事务）的类声明为 `final`。
**原文依据**：第 20 讲，`ApacheHttpClient` 被定义为 `public final class`，CGLIB 无法继承；把 `proxy-target-class` 改为 `false` 后 `within(feign.Client+)` 成功切入。
**例外/边界**：原文未涉及自定义 `InvocationHandler` 或 `ProxyFactory` 的实现细节。

### 4.4 配置源有优先级：环境变量/系统属性悄悄覆盖配置文件
**症状**：`management.server.port=45679` 被环境变量 `MANAGEMENT_SERVER_PORT=12345` 覆盖，actuator 端口变 12345，监控系统判定程序离线；`user.name=defaultadminname` 读出来却是 `zhuye`（系统属性里已有 `user.name`）。
**错误写法**：
```properties
management.server.port=45679
user.name=defaultadminname        # 与 JVM 系统属性 user.name 同名，被覆盖
```
**正确写法**：
```properties
management.server.port=45679
app.default-admin-name=defaultadminname   # 用项目自己的前缀，避开系统属性/环境变量命名空间
```
```java
// 排查配置不生效时，遍历所有配置源，打印每个源里的同名值与最终取值
@Autowired private StandardEnvironment env;
env.getPropertySources().forEach(ps -> {
    if (ps.containsProperty("management.server.port")) {
        log.info("{} -> {} 实际取值：{}", ps, ps.getProperty("management.server.port"),
                env.getProperty("management.server.port"));
    }
});
```
**规则**：
- MUST 知道同名配置项按配置源优先级取值，越靠前优先级越高，命中即返回；实测顺序为：`ConfigurationPropertySourcesPropertySource(configurationProperties)` → `servletConfigInitParams` → `servletContextInitParams` → `systemProperties` → `systemEnvironment` → `random` → `applicationConfig: [classpath:/application.properties]` → `springCloudClientHostInfo` → `defaultProperties`。
- MUST NOT 用 `user.name` 这类与系统属性/环境变量同名的 key 承载业务配置；MUST 给自定义配置加项目前缀。
- MUST 在排查"配置不生效"时遍历 `env.getPropertySources()`，同时打印每个源里的同名值与 `env.getProperty(key)` 的最终取值。
- MUST 注意环境变量与 property 名的映射（点转下划线、大写，如 `management.server.port` ↔ `MANAGEMENT_SERVER_PORT`）。
**原文依据**：第 20 讲，`management.server.port` 有三处定义（configurationProperties、systemEnvironment、applicationConfig），`user.name` 有三处定义（configurationProperties、systemProperties、applicationConfig），实际取值都由优先级更高的源提供。
**例外/边界**：原文未涉及 `@Value`/`@ConfigurationProperties` 的绑定细节，也未给出配置源的完整官方清单（原文让参考官方文档）。

### 4.5 只看源码表象：配置源"劫持"了遍历逻辑
**症状**：按 `PropertySourcesPropertyResolver.getProperty` 源码理解应按 `propertySourceList` 顺序遍历；实际第一位是 `ConfigurationPropertySourcesPropertySource`，值由它直接返回、后面的源根本没被遍历，且它遍历的列表里又包含自己，看似死循环。
**错误写法**：
```java
// 错误结论：只要读 PropertySourcesPropertyResolver，就理解了配置查询过程
for (PropertySource<?> ps : this.propertySources) { ... }   // 实际被第一位"劫持"
```
**正确写法**：
```java
// 以运行时事实为准：先看 env.getPropertySources() 的实际输出，再下断点/用 Arthas 跟调用栈
// ConfigurationPropertySources.attach(environment) 在 SpringApplication.prepareEnvironment 中被调用，
// 通过 sources.addFirst(new ConfigurationPropertySourcesPropertySource(...)) 抢占第一位；
// SpringConfigurationPropertySources.SourcesIterator.isIgnored 会跳过 StubPropertySource 与该代理源，避免自引用死循环
```
**规则**：
- MUST 分析 Spring 配置查询时以运行时事实为准（`env.getPropertySources()` 输出、断点、Arthas 调用栈），MUST NOT 只凭源码表象下结论。
- MUST 知道 `ConfigurationPropertySources.attach` 在 `SpringApplication.prepareEnvironment` 中把 `ConfigurationPropertySourcesPropertySource` 加到配置源第一位；`SpringConfigurationPropertySources.SourcesIterator` 通过 `isIgnored` 排除它自己。
- MUST 知道 `MutablePropertySources` 用 `CopyOnWriteArrayList` 存配置源，并用 `addFirst`/`addLast`/`addBefore`/`addAfter` 控制顺序。
**原文依据**：第 20 讲，`ConfigurationPropertySourcesPropertySource` 是所有配置源中的第一个，"实现了对 PropertySourcesPropertyResolver 中遍历逻辑的'劫持'"。
**例外/边界**：原文未涉及 Spring Cloud 各版本配置源差异的具体清单。

## 自查清单

**JVM 与内存**
- [ ] 缓存/索引里同一个业务实体只保留一份实例（先按唯一键去重，再让多个 Key 复用）
- [ ] 启动期全量加载缓存前做过容量估算，必要时用堆 Dump 实测
- [ ] 用 `WeakHashMap`/`ConcurrentReferenceHashMap` 前确认 Value 没有强引用 Key
- [ ] 线程池使用有界队列 + 明确的拒绝策略，没有无上限线程数
- [ ] `server.max-http-header-size` 等限制类参数按实际需求设置并留 2~5 倍余量，没有超大值
- [ ] 生产开启了 `-XX:+HeapDumpOnOutOfMemoryError` 与 GC 日志；排障时用 `jstat`/`jmap`/MAT 并先区分 OOM 类型

**反射、注解与泛型**
- [ ] 反射调用重载方法时用"方法名 + 参数类型"定位，区分 `Integer.TYPE` 与 `Integer.class`
- [ ] 继承泛型父类时显式指定类型参数，重写方法一律加 `@Override`
- [ ] 反射遍历方法时用 `!method.isBridge()` 过滤桥接方法，并区分 `getMethods` 与 `getDeclaredMethods`
- [ ] 自定义注解有 `@Retention(RUNTIME)` 与 `@Target`，需要类注解继承时加 `@Inherited`；跨继承链取注解用 `AnnotatedElementUtils.findMergedAnnotation`
- [ ] 反射代码中有断言，遇到非预期直接抛异常，没有假设编译产物等于源码

**Spring IoC 与 AOP**
- [ ] 标 `@Service`/`@Component` 前评估过类及其父类是否有状态
- [ ] 单例 Bean 注入 prototype Bean 时设置了 `proxyMode = ScopedProxyMode.TARGET_CLASS`
- [ ] 自定义切面与一组同类型 Bean 都用 `@Order` 明确优先级/顺序，没有依赖默认值或注入顺序
- [ ] 切面没有吞掉业务异常；取注解按"方法 → 声明类 → 默认"回退

**Spring 带来的复杂度**
- [ ] 写切点前确认目标对象是容器管理的 Bean（必要时看自动装配条件与初始化调用栈）
- [ ] 切"通用执行逻辑"用 `within(feign.Client+)`，切"某个注解标记的接口"才用 `@within`
- [ ] 没有把需要被 AOP 代理的类声明为 `final`；必要时设置 `spring.aop.proxy-target-class=false`
- [ ] 业务配置 key 不与系统属性/环境变量同名，且带项目前缀
- [ ] 排查配置不生效时遍历 `env.getPropertySources()` 打印各源同名值与最终取值
- [ ] 分析 Spring 配置/装配行为时以调试与运行时输出为准，不只看源码表象
