# 分册 03-02：Spring Bean 生命周期与 AOP

> 来源：傅健《Spring 编程常见错误 50 例》第 04–06 讲。本册是 [AGENT.md](../../AGENT.md) 的分册之一。
> 规则词义：`MUST` = 必须，`MUST NOT` = 禁止，`SHOULD` = 建议。

## 一、Bean 生命周期

### 1.1 构造器内抛空指针异常（构造器里使用 `@Autowired` 注入的字段）

**症状**：`@Component`/`@Service` 类里用 `@Autowired` 标记了成员字段，同时在**默认构造器（或任何构造器）体内**直接调用该字段的方法，启动即抛 `NullPointerException`，且 NPE 的堆栈顶帧落在该构造器内。机械可识别的特征：同一个类中同时出现 `@Autowired private X x;`（字段注入）与 `public Foo() { x.something(); }`（构造器中读写该字段）。

**错误写法**：

```java
@Component
public class LightMgrService {
    @Autowired
    private LightService lightService;

    public LightMgrService() {
        lightService.check();   // NPE：此时 populateBean 还没执行
    }
}
```

**正确写法**：

```java
// 方案一（首选）：构造器参数隐式注入，实例化时依赖已就绪
@Component
public class LightMgrService {
    private final LightService lightService;

    public LightMgrService(LightService lightService) {
        this.lightService = lightService;
        lightService.check();
    }
}
```

```java
// 方案二：字段注入保持不动，把初始化逻辑搬到 @PostConstruct 方法里
@Component
public class LightMgrService {
    @Autowired
    private LightService lightService;

    @PostConstruct
    public void init() {
        lightService.check();
    }
}
```

```java
// 方案三：实现 InitializingBean，在 afterPropertiesSet() 中执行初始化代码
@Component
public class LightMgrService implements InitializingBean {
    @Autowired
    private LightService lightService;

    @Override
    public void afterPropertiesSet() throws Exception {
        lightService.check();
    }
}
```

**规则**：
- MUST NOT 在任何构造器体内访问由 `@Autowired` 字段注入的成员（字段注入的赋值发生在构造器执行之后）；需要构造期就绪的依赖，MUST 改为构造器参数注入（隐式注入）并赋给字段。
- SHOULD 优先使用构造器参数隐式注入作为依赖注入方式，它是能直接规避本问题的 Spring 最佳实践。
- MUST 在"必须在属性注入完成后才执行"的初始化逻辑上使用 `@PostConstruct` 标注的方法，或实现 `InitializingBean` 的 `afterPropertiesSet()`；MUST NOT 把这类逻辑写在构造器里。
- MUST 保证一个 Bean 内只有一种初始化回调风格可预测地生效：同一 Bean 同时存在 `@PostConstruct` 与 `afterPropertiesSet()` 时，`@PostConstruct` 先执行、`afterPropertiesSet()` 后执行，两者都会被执行，不要把互相依赖的初始化拆到两处。
- SHOULD NOT 用"在构造器里 new 出依赖"来绕过 NPE，这会把 Bean 交给容器管理之外。

**原文依据**：第 04 讲·案例 1，`doCreateBean()` 严格按 `createBeanInstance`（实例化 Bean）→ `populateBean`（注入 Bean 依赖）→ `initializeBean`（初始化 Bean，例如执行 `@PostConstruct` 标记的方法）三步执行；`createBeanInstance` 最终走到 `BeanUtils.instantiateClass()` 的 `ctor.newInstance(args)`，默认构造器在实例化时被自动调用、Spring 无法控制，而此时 `populateBean` 尚未执行，`LightService` 字段仍是 `null`。`@PostConstruct` 由 `CommonAnnotationBeanPostProcessor`（继承自 `InitDestroyAnnotationBeanPostProcessor`）在 `applyBeanPostProcessorsBeforeInitialization` 中经 `buildLifecycleMetadata` 查找并调用；`InitializingBean` 由 `invokeInitMethods` 判断 `bean instanceof InitializingBean` 后调用 `afterPropertiesSet()`。

**例外/边界**：原文未涉及构造器注入与字段注入混用时的循环依赖处理、`@PostConstruct` 在 `prototype` 作用域下的执行次数，也未涉及 JDK 9+ 中 `javax.annotation.PostConstruct` 的包名迁移问题。

### 1.2 意外触发 shutdown 方法（`@Bean` 的 `destroyMethod` 推断）

**症状**：把一个原本用 `@Service` 注册的类改为在 `@Configuration` 类里用 `@Bean` 方法注册，类里存在名为 `close()` 或 `shutdown()` 的方法；此后**没有任何人显式调用它**，Spring 容器关闭（`ConfigurableApplicationContext#close()`、应用重启、`SpringApplication.run(...)` 返回后 `context.close()`）时该方法却被自动执行。机械可识别的特征：`@Bean` 方法未显式设置 `destroyMethod`，而被注册类里存在 `close()`/`shutdown()` 方法，或实现了 `AutoCloseable`。

**错误写法**：

```java
@Service
public class LightService {
    public void shutdown() {          // @Service 注册时不会被执行
        System.out.println("shutting down all lights");
    }
}
```

```java
@Configuration
public class BeanConfiguration {
    @Bean
    public LightService getTransmission() {   // 改成 @Bean 后 shutdown() 被容器自动调用
        return new LightService();
    }
}
```

**正确写法**：

```java
@Configuration
public class BeanConfiguration {
    @Bean(destroyMethod = "")          // 显式关闭推断
    public LightService getTransmission() {
        return new LightService();
    }
}
```

```java
// 或者：避免在 Java 类中定义带特殊意义动词的方法（不要叫 close/shutdown）
@Configuration
public class BeanConfiguration {
    @Bean
    public LightService getTransmission() {
        return new LightService();
    }
}
```

**规则**：
- MUST 在使用 `@Bean` 注册对象前确认该对象的类里是否有 `close()` 或 `shutdown()` 方法；若这两个方法不是"销毁回调"，MUST 显式写成 `@Bean(destroyMethod = "")` 关闭推断。
- MUST NOT 把业务语义的 `close()`/`shutdown()` 方法名用在一个会被 `@Bean` 注册的类上；SHOULD 改用 `closeLights()` 这类不含特殊动词的命名，或显式声明 `@Bean(destroyMethod = "...")` 指定真正要调用的销毁方法。
- MUST 区分注册方式带来的销毁语义差异：`@Bean` 注册的 Bean 默认 `destroyMethod = AbstractBeanDefinition.INFER_METHOD`（会推断 `close`/`shutdown`），`@Component`/`@Service` 注册的 Bean 其 `destroyMethodName` 为 `null`（不推断、不会自动调用同名方法）。
- MUST NOT 期望仅靠"方法名恰好叫 shutdown"就让 `@Service` 注册的 Bean 获得销毁回调；需要销毁逻辑时 MUST 显式实现 `DisposableBean` 的 `destroy()`、使用 `@PreDestroy`，或在 `@Bean` 上显式指定 `destroyMethod`。
- SHOULD 在使用任何不熟悉的注解前先读该注解的注释（`@Bean#destroyMethod` 的注释已完整说明推断规则）。
- MUST NOT 把有副作用的释放逻辑放在 `prototype` 作用域的 Bean 上并期望容器调用：`registerDisposableBeanIfNecessary` 以 `!mbd.isPrototype()` 为前提，`prototype` Bean 不会被注册销毁回调，容器不负责其销毁。

**原文依据**：第 04 讲·案例 2，`@Bean` 未设置 `destroyMethod` 时取值为 `AbstractBeanDefinition.INFER_METHOD`，`DisposableBeanAdapter#inferDestroyMethodIfNecessary` 在 Bean 未实现 `DisposableBean` 时先找 `close` 方法、找不到再找 `shutdown` 方法，找到就记录方法名；调用链为 `doCreateBean`→`registerDisposableBeanIfNecessary`→`registerDisposableBean(new DisposableBeanAdapter)`→`inferDestroyMethodIfNecessary`，`DisposableBeanAdapter` 存入 `DefaultSingletonBeanRegistry#disposableBeans`，直到容器 `close()` 触发 `destroySingleton` 时被取出执行。`@Service` 路径下 `destroyMethodName` 为 `null`，`DisposableBeanAdapter#hasDestroyMethod` 不满足条件，因此不注册 `DisposableBeanAdapter`，`shutdown` 不会被调用；`doCreateBean` 掌控了 Bean 实例的创建、依赖注入、定制初始化方法回调与 Disposable 方法注册四个关键节点。

**例外/边界**：原文在思考题中提出"`@Service` 注册的类实现 `Closeable` 接口后 `close()` 是否会在容器销毁时自动执行"，但未给出结论，故此处不作断言；原文未涉及 `@PreDestroy` 与 `destroyMethod` 同时存在时的执行顺序，也未涉及 `@Bean` 的 `destroyMethod` 推断在 `AutoCloseable` 上的完整分支细节。

## 二、AOP（上）

### 2.1 this 调用的当前类方法无法被拦截

**症状**：切面写好了、切点表达式也命中目标方法，但从外部调用入口方法（如 Controller 调 `electricService.charge()`）时，入口方法内部用 `this.pay()` 调用的那个方法上的通知**完全没执行**，控制台只打印业务日志（`Electric charging ...` / `Pay with alipay ...`），没有 `Pay method time cost(ms): ...`。机械可识别的特征：切点指向方法 `pay()`，而 `pay()` 的唯一调用点在同一个类内部，写作 `this.pay()` 或裸调 `pay()`。

**错误写法**：

```java
@Service
public class ElectricService {
    public void charge() throws Exception {
        System.out.println("Electric charging ...");
        this.pay();          // this 是原始对象，不走代理 → 通知不生效
    }

    public void pay() throws Exception {
        System.out.println("Pay with alipay ...");
        Thread.sleep(1000);
    }
}

@Aspect
@Service
@Slf4j
public class AopConfig {
    @Around("execution(* com.spring.puzzle.class5.example1.ElectricService.pay()) ")
    public void recordPayPerformance(ProceedingJoinPoint joinPoint) throws Throwable {
        long start = System.currentTimeMillis();
        joinPoint.proceed();
        long end = System.currentTimeMillis();
        System.out.println("Pay method time cost（ms）: " + (end - start));
    }
}
```

**正确写法**：

```java
// 方案一：自注入代理对象，用代理去调用目标方法
@Service
public class ElectricService {
    @Autowired
    ElectricService electricService;   // 容器注入的是代理对象

    public void charge() throws Exception {
        System.out.println("Electric charging ...");
        //this.pay();
        electricService.pay();
    }

    public void pay() throws Exception { /* ... */ }
}
```

```java
// 方案二：从 AopContext 取当前线程绑定的代理，必须先开启 exposeProxy
@SpringBootApplication
@EnableAspectJAutoProxy(exposeProxy = true)
public class Application { /* 省略非关键代码 */ }
```

```java
@Service
public class ElectricService {
    public void charge() throws Exception {
        System.out.println("Electric charging ...");
        ElectricService electric = ((ElectricService) AopContext.currentProxy());
        electric.pay();
    }

    public void pay() throws Exception { /* ... */ }
}
```

**规则**：
- MUST NOT 依赖 `this.method()` 或同类内部裸调 `method()` 来触发切面增强；`this` 引用的是未被包装的原始对象，不具备 AOP 能力，只有引用**被动态代理创建出来的对象**才会被增强。
- MUST 在需要让类内调用也走切面时，改为经由代理调用：SHOULD 首选 `@Autowired` 自注入本类类型字段后通过该字段调用；也可使用 `AopContext.currentProxy()` 强转后调用。
- MUST 在使用 `AopContext.currentProxy()` 时，同时把 `@EnableAspectJAutoProxy` 的 `exposeProxy` 显式设为 `true`；其原理是通过 `ThreadLocal` 把 Proxy 与当前线程绑定，未开启 `exposeProxy` 时直接调用会报错。
- MUST NOT 把"切面没生效"归因于切点写错而忽略调用路径：先用"调用方拿到的是代理对象还是普通对象"这一条判断，入口方法从容器（`@Autowired`）拿到的才是增强过的 Bean。
- SHOULD 在设计上避免"必须靠自调用触发切面"的写法：把需要增强的方法抽到独立的 Bean（如 `PayService`）中由外部注入调用，比自注入更清晰。
- MUST NOT 认为 `@Aspect`/`@Service` 标注的切面类本身会让同类内部调用获得增强；切面只改变容器中该 Bean 的引用形态。

**原文依据**：第 05 讲·案例 1，调试可见 `this` 对应的就是一个普通的 `ElectricService` 对象，而 Controller 层 `@Autowired` 装配到的 `ElectricService` 是被 Spring 增强过的 Bean。代理创建时机是创建 Bean 时，由 `AnnotationAwareAspectJAutoProxyCreator`（本质是一种 `BeanPostProcessor`）在 `initializeBean` 过程中的 `postProcessAfterInitialization` 里调用 `wrapIfNecessary`，把创建的原始 Bean 对象 wrap 成代理对象作为 Bean 返回；`wrapIfNecessary` 中若 `getAdvicesAndAdvisorsForBean` 结果不为 `DO_NOT_PROXY` 则走 `createProxy(bean.getClass(), beanName, specificInterceptors, new SingletonTargetSource(bean))`，由 `ProxyFactory` 装载 advisors 与目标对象后 `getProxy()` 得到代理。因此从 Spring 中获取到的对象都是代理对象、具有 AOP 功能，而 `this` 引用的普通对象没有。非 Spring Boot 程序除添加 AOP 依赖外，常用 `@EnableAspectJAutoProxy` 开启 AOP，该注解引入 `AspectJAutoProxyRegistrar`，通过实现 `ImportBeanDefinitionRegistrar` 完成 AOP 相关 Bean 的准备。

**例外/边界**：原文未涉及 `@EnableAspectJAutoProxy` 的 `proxyTargetClass` 属性、自注入时构造器注入与字段注入的差异（构造器自注入会构成循环依赖），也未涉及 `AopContext` 在异步/线程池场景下 ThreadLocal 不传递的问题。

### 2.2 直接访问被拦截类的属性抛空指针异常

**症状**：类里有一个**就地初始化的属性**（如 `public final User adminUser = new User("202101166");`），调用方在类外通过该属性读取字段（`adminUserService.adminUser.getPayNum()`）。一旦给这个类加上切面（例如给它的 `login()` 加 `@Before`），同一行代码立刻抛 `NullPointerException`，调试可见代理对象的该属性为 `null`。机械可识别的特征：从容器注入的 Bean 上直接 `bean.publicField.xxx()`，且该 Bean 已被 AOP 增强。

**错误写法**：

```java
@Service
public class AdminUserService {
    public final User adminUser = new User("202101166");   // 原始对象里被初始化，代理对象里为 null

    public void login() {
        System.out.println("admin user login...");
    }
}

@Aspect
@Service
@Slf4j
public class AopConfig {
    @Before("execution(* com.spring.puzzle.class5.example2.AdminUserService.login(..)) ")
    public void logAdminLogin(JoinPoint pjp) throws Throwable {
        System.out.println("! admin login ...");
    }
}
```

```java
// 调用方：加切面后这一行抛 NPE
String payNum = adminUserService.adminUser.getPayNum();
```

**正确写法**：

```java
@Service
public class AdminUserService {
    private final User user = new User("202101166");

    public User getAdminUser() {      // 通过方法内部访问，代理会把调用委托给原始对象
        return user;
    }

    public void login() {
        System.out.println("admin user login...");
    }
}
```

```java
// 调用方改为走方法
String payNum = adminUserService.getAdminUser().getPayNum();
```

**规则**：
- MUST NOT 从容器注入的（可能被 AOP 增强的）Bean 上直接读取其属性字段；SHOULD 一律通过 getter 方法访问，由代理把方法调用委托给原始对象，原始对象中的类属性是已初始化且存在的。
- MUST 为会被 AOP 增强的类提供 getter（如 `getAdminUser()`/`getUser()`）而不是暴露 public 字段；这也是本问题的修正方式。
- SHOULD NOT 把"属性在类里就地初始化了"当作它一定非空的前提：CGLIB 代理实例由 `objenesis` 创建，最终走 JDK 的 `ReflectionFactory.newConstructorForSerialization()`，这种方式创建出来的对象**不会初始化类成员变量**。
- MUST 了解三种反射实例化方式的差别：`java.lang.Class.newInstance()` 与 `java.lang.reflect.Constructor.newInstance()` 都会同时初始化类成员变量，而 `sun.reflect.ReflectionFactory.newConstructorForSerialization().newInstance()` 不会。
- MUST NOT 把 `spring.objenesis.ignore` 当作常规修复手段；将它设为 `true` 后 `adminUser` 不再为 `null`，但这是改变代理实例化方式，只适合作为定位问题的验证或个别场景的兜底。
- MUST 在给一个已有类新增切面时，回归检查所有"从外部直接读该 Bean 属性"的调用点，因为切面会把这个 Bean 换成 CGLIB 代理（`AdminUserService$$EnhancerBySpringCGLIB$$xxxx`）从而改变属性可见性行为。

**原文依据**：第 05 讲·案例 2，加入 AOP 后 `AdminUserService` 变成 `AdminUserService$$EnhancerBySpringCGLIB$$xxxx`，它是 `AdminUserService` 的子类，overwrite 所有 public 和 protected 方法并在内部把调用委托给原始 `AdminUserService` 实例；CGLIB 中 AOP 基于 `org.springframework.cglib.proxy` 包的 `Enhancer` 与 `MethodInterceptor` 实现，三步为：定义自定义 `MethodInterceptor` 负责委托方法执行、创建 `Enhancer` 并设置 Callback 为该 `MethodInterceptor`、`enhancer.create()` 创建代理。`ProxyFactory.getProxy` → `createAopProxy().getProxy()` → `CglibAopProxy#getProxy` 中 `createEnhancer()`、`getCallbacks(rootClass)`（Callback 中含 `DynamicAdvisedInterceptor`，即 `MethodInterceptor`）、`createProxyClassAndInstance(enhancer, callbacks)`；后者先 `enhancer.createClass()`，再在 `objenesis.isWorthTrying()` 为 true 时 `objenesis.newInstance(proxyClass, ...)`，失败才回退普通反射构造器。`objenesis` 方式最终用 `ReflectionFactory.newConstructorForSerialization()` 完成实例化，不初始化类成员变量，故代理对象的 `adminUser` 为 `null`。而通过 getter 能取到值，是因为 `setCallbacks(callbacks)` 注入的 `DynamicAdvisedInterceptor#intercept()` 会先 `this.advised.getTargetSource()` 拿到被代理的原始对象，再 `methodProxy.invoke(target, argsToUse)` 或构造 `CglibMethodInvocation(...).proceed()`，原始对象中类属性已实例化且存在。

**例外/边界**：原文给出 `spring.objenesis.ignore=true` 可使代理对象属性不为 `null`，但未说明该参数对代理创建性能与 `final` 字段赋值的全部影响；原文未涉及 CGLIB 代理下 `final` 字段、静态字段以及 `private` 字段（`private` 方法本身不能被 overwrite 增强）的具体表现。

## 三、AOP（下）

### 3.1 错乱混合不同类型的增强（`@Around` 与 `@Before` 同切面同切点）

**症状**：同一个切面类里对**同一个切点**同时写了 `@Before` 和 `@Around`，运行后 `@Around` 统计出的耗时远大于目标方法的真实耗时（例：`charge()` 只打印一行日志，却报 `charge method time cost: 1022 (ms)`），因为耗时把 `@Before` 里模拟鉴权的 `Thread.sleep(1000)` 也算进去了；日志顺序表现为先 `validating user authority`、再 `Electric charging ...`、最后 `charge method time cost: 1022 (ms)`。机械可识别的特征：同一个 `@Aspect` 类中对同一 `execution(...)` 切点声明了多种增强类型（`Around`/`Before`/`After`/`AfterReturning`/`AfterThrowing`），且 `@Around` 的统计区间覆盖了其他增强的执行时间。

**错误写法**：

```java
@Aspect
@Service
public class AopConfig {
    @Before("execution(* com.spring.puzzle.class6.example1.ElectricService.charge()) ")
    public void checkAuthority(JoinPoint pjp) throws Throwable {
        System.out.println("validating user authority");
        Thread.sleep(1000);          // 鉴权耗时 1s
    }

    @Around("execution(* com.spring.puzzle.class6.example1.ElectricService.charge()) ")
    public void recordPerformance(ProceedingJoinPoint pjp) throws Throwable {
        long start = System.currentTimeMillis();
        pjp.proceed();               // Around 优先级高于 Before，把鉴权耗时一起统计了
        long end = System.currentTimeMillis();
        System.out.println("charge method time cost: " + (end - start));
    }
}
```

**正确写法**：

```java
@Service
public class ElectricService {
    @Autowired
    ElectricService electricService;

    public void charge() {                 // 仍被 @Before 鉴权拦截
        electricService.doCharge();
    }

    public void doCharge() {               // 只被 @Around 性能统计拦截
        System.out.println("Electric charging ...");
    }
}
```

```java
@Aspect
@Service
public class AopConfig {
    @Before("execution(* com.spring.puzzle.class6.example1.ElectricService.charge()) ")
    public void checkAuthority(JoinPoint pjp) throws Throwable {
        System.out.println("validating user authority");
        Thread.sleep(1000);
    }

    @Around("execution(* com.spring.puzzle.class6.example1.ElectricService.doCharge()) ")
    public void recordPerformance(ProceedingJoinPoint pjp) throws Throwable {
        long start = System.currentTimeMillis();
        pjp.proceed();
        long end = System.currentTimeMillis();
        System.out.println("charge method time cost: " + (end - start));
    }
}
```

**规则**：
- MUST 记住同一 `@Aspect` 内不同类型增强的固定优先级：`Around.class` → `Before.class` → `After.class` → `AfterReturning.class` → `AfterThrowing.class`，**排序越靠前，优先级越高**；`@Around` 的执行区间天然包住 `@Before`。
- MUST NOT 把"性能统计"和"鉴权/校验"两类增强挂在同一个被统计方法上并期望耗时只包含业务逻辑；SHOULD 把业务逻辑下沉到新的方法（如 `doCharge()`），性能统计切点指向该方法，权限校验仍拦截原入口方法（如 `charge()`）。
- MUST 用"拆分被拦截方法 + 各自切点"的方式解耦不同关注点，而 MUST NOT 依赖"调换增强方法的书写顺序"来调整不同类型增强的先后。
- MUST NOT 用比较器细节当作绕过手段：候选 Advisor 的顺序在 `@Aspect` 标记的 Bean（如 `AopConfig`）构建时就已确定并存入缓存（`BeanFactoryAspectJAdvisorsBuilder#advisorsCache`），后续创建代理时直接取用这个排好序的候选集合。
- SHOULD 在排查"切面执行顺序"问题时按两条线索定位：`candidateAdvisors` 的顺序，以及 `sortAdvisors` 进行的排序。
- SHOULD 在 `@Around` 中调用 `pjp.proceed()` 以放行原方法（原文示例均如此书写）；MUST NOT 在环绕通知里静默吞掉 `proceed()`，否则目标方法不会执行。

**原文依据**：第 06 讲·案例 1，代理对象的 advisors 由 `AbstractAutoProxyCreator#createProxy` 中 `buildAdvisors(beanName, specificInterceptors)` 构建并 `proxyFactory.addAdvisors(advisors)`，advisors 的顺序决定多增强时谁先执行；`specificInterceptors` 来自 `AbstractAdvisorAutoProxyCreator#getAdvicesAndAdvisorsForBean` → `findEligibleAdvisors`（`findCandidateAdvisors` 找候选、`findAdvisorsThatCanApply` 算匹配、`extendAdvisors`、非空时 `sortAdvisors` 排序）。顺序由 `candidateAdvisors` 的顺序与 `sortAdvisors` 的排序共同决定，其中 `candidateAdvisors` 在 `@Aspect` 标记的 `AopConfig` Bean 构建时即已排序并存入 `BeanFactoryAspectJAdvisorsBuilder#advisorsCache`（可通过 AopConfig Bean 构建的堆栈验证）。排序关键在 `ReflectiveAspectJAdvisorFactory#getAdvisorMethods` 的 `methods.sort(METHOD_COMPARATOR)`，`METHOD_COMPARATOR` 由 `adviceKindComparator`（`ConvertingComparator` 包装 `InstanceComparator<>(Around.class, Before.class, After.class, AfterReturning.class, AfterThrowing.class)`）`.thenComparing(methodNameComparator)` 合成；`ConvertingComparator#compare` 先用 lambda 把 `Method` 转成其上标注的增强注解（`findAspectJAnnotationOnMethod` 依次查找 `Pointcut, Around, Before, After, AfterReturning, AfterThrowing`），再交给基准比较器 `InstanceComparator`，其 `getOrder()` 返回注解在 `instanceOrder` 中的序号、序号越小越靠前，故最终顺序为 `Around.class, Before.class, After.class, AfterReturning.class, AfterThrowing.class`。因此 `Around` 优先级高于 `Before`，性能统计耗时包含权限验证耗时。

**例外/边界**：原文未涉及 `@Pointcut` 抽取公共切点表达式、`@Order` 对切面类之间顺序的影响，也未涉及 `@EnableAspectJAutoProxy` 的 `proxyTargetClass` 属性与 JDK 动态代理/CGLIB 的选择策略；原文给出的修正方案只是"不允许拆分类时的替代思路"，其思考题明确指出该方案"还不够优美"但未给出更优方案。

### 3.2 错乱混合同类型增强（同切面多个 `@Before` 命中同一方法）

**症状**：同一个切面里对同一方法写了两个同类型增强（都是 `@Before`），其中后写的那个负责鉴权并直接抛异常，预期是"鉴权失败则业务方法不被调用、前置日志也不该输出"，实际却是：日志先被打印（`step into ->void com.spring.puzzle.class6.example2.Electric.charge()`），随后才抛 `Exception in thread "main" java.lang.RuntimeException: authority check failed`，导致调用量统计严重失真。机械可识别的特征：同一 `@Aspect` 中对同一 `execution(...)` 存在多个同类增强方法，且它们的相对执行顺序与代码书写先后不一致。

**错误写法**：

```java
@Aspect
@Service
public class AopConfig {
    @Before("execution(* com.spring.puzzle.class5.example2.ElectricService.charge())")
    public void logBeforeMethod(JoinPoint pjp) throws Throwable {
        System.out.println("step into ->" + pjp.getSignature());
    }

    @Before("execution(* com.spring.puzzle.class5.example2.ElectricService.charge()) ")
    public void validateAuthority(JoinPoint pjp) throws Throwable {
        throw new RuntimeException("authority check failed");
    }
}
```

**正确写法**：

```java
@Aspect
@Service
public class AopConfig {
    @Before("execution(* com.spring.puzzle.class6.example2.ElectricService.charge())")
    public void logBeforeMethod(JoinPoint pjp) throws Throwable {
        System.out.println("step into ->" + pjp.getSignature());
    }

    @Before("execution(* com.spring.puzzle.class6.example2.ElectricService.charge()) ")
    public void checkAuthority(JoinPoint pjp) throws Throwable {   // 改名：c < l，排序靠前
        throw new RuntimeException("authority check failed");
    }
}
```

**规则**：
- MUST 记住同一 `@Aspect` 内多个**同类型**增强的执行顺序只与方法名有关，MUST NOT 依据代码书写先后（谁先定义、谁后定义）判断先后。
- MUST 按方法名排序规则推算顺序：先逐字符比较方法名的 ASCII 码，第一个不同字符的 ASCII 码越小排序越靠前；若一个方法名是另一个的子串且长度更短，则短者靠前。
- SHOULD 在需要"先鉴权、后记日志"时，把鉴权方法命名为排序靠前的名字（如把 `validateAuthority()` 改为 `checkAuthority()`，比较字符 `c` 与 `l`，`checkAuthority` 优先执行）。
- MUST NOT 依赖方法名排序来编排有严格先后依赖的多个增强；SHOULD 把强依赖的增强合并进同一个 `@Around`，或用不同切面 + `@Order` 显式控制（原文未涉及 `@Order` 用法）。
- SHOULD 在切面里出现多个同类增强时，逐个核对方法名与期望执行顺序，避免"统计/日志类增强"跑在"鉴权类增强"之前而产生失真数据。

**原文依据**：第 06 讲·案例 2，`METHOD_COMPARATOR` 是 `adviceKindComparator.thenComparing(methodNameComparator)` 构成的连续比较器，任意两个比较器都可通过内置的 `thenComparing()` 连接、按连接顺序依次比较。第二个比较器 `methodNameComparator` 仍由 `ConvertingComparator` 构造（构造器 `ConvertingComparator(Converter<S, T> converter)` 内部调用 `this(Comparators.comparable(), converter)`，`Comparators.comparable()` 返回 `ComparableComparator.INSTANCE`），`ComparableComparator#compare` 直接调用 `o1.compareTo(o2)`，最终调用 `String#compareTo`：长度相同时逐字符比较、返回 `c1 - c2`（ASCII 码小者靠前），长度不同且短者是长的子集时返回 `len1 - len2`（短者靠前）。故 `validateAuthority()` 改名为 `checkAuthority()` 后，排序实际是在比较字符 `l` 和 `c`，`checkAuthority()` 排序靠前、被优先执行，问题得以解决。

**例外/边界**：原文未涉及 `@Order` 注解、`Ordered` 接口对切面之间顺序的控制，也未涉及 `@AfterThrowing` 与 `@AfterReturning` 在同一方法上的实际执行细节；原文思考题指出两个案例的修正方案"虽然改动很小，但是都还不够优美"，但未给出更优美的替代方案及源码，故此处不补写。

## 自查清单

- [ ] 类中不存在"构造器体内访问 `@Autowired` 字段注入的成员"的写法；构造期就要用的依赖一律走构造器参数隐式注入。
- [ ] 所有"必须在属性注入完成后执行"的初始化逻辑都放在 `@PostConstruct` 方法或 `InitializingBean#afterPropertiesSet()` 中，没有留在构造器里。
- [ ] 同一个 Bean 内没有把互相依赖的初始化逻辑拆到 `@PostConstruct` 与 `afterPropertiesSet()` 两处（两者都会执行，`@PostConstruct` 在前）。
- [ ] 每个 `@Bean` 方法都确认过被注册类是否存在 `close()`/`shutdown()` 方法；若存在且不是销毁回调，已写成 `@Bean(destroyMethod = "")` 或改用 `closeLights()` 这类不含特殊动词的方法名。
- [ ] 没有把带副作用的释放逻辑放在 `prototype` Bean 上并期待容器调用（`!mbd.isPrototype()` 是注册销毁回调的前提）。
- [ ] 所有切面增强的目标方法，都不是通过 `this.method()` 或同类内部裸调 `method()` 触发的；类内自调用一律经由 `@Autowired` 自注入的字段或 `AopContext.currentProxy()` 走代理。
- [ ] 使用 `AopContext.currentProxy()` 的工程，`@EnableAspectJAutoProxy(exposeProxy = true)` 已显式开启。
- [ ] 新增切面的类，其属性一律通过 getter 访问，调用方没有出现 `bean.publicField.xxx()` 的直接字段读取（CGLIB 代理实例的属性不会被初始化）。
- [ ] 已知晓 `Class.newInstance()` / `Constructor.newInstance()` 会初始化类成员变量，而 `ReflectionFactory.newConstructorForSerialization().newInstance()`（objenesis 路径）不会；`spring.objenesis.ignore=true` 只作为验证手段而非默认修复。
- [ ] 没有在同一个 `@Aspect` 中把 `@Around` 性能统计与 `@Before` 鉴权挂在同一个方法上；需要分开统计时已把业务逻辑下沉到 `doCharge()` 并让切点分别指向 `charge()` 与 `doCharge()`。
- [ ] 清楚同切面不同类型增强的优先级为 `Around.class` → `Before.class` → `After.class` → `AfterReturning.class` → `AfterThrowing.class`，未尝试靠调整书写顺序改变先后。
- [ ] `@Around` 方法内调用了 `pjp.proceed()`，没有静默吞掉目标方法。
- [ ] 同一 `@Aspect` 内存在多个同类型增强时，已逐个核对其执行顺序（方法名字符 ASCII 码小者靠前，短且为子串者靠前），鉴权类增强的方法名排在日志/统计类增强之前。
- [ ] 没有依赖方法名排序来编排有严格先后依赖的增强；强依赖逻辑已合并到同一个 `@Around` 中。
- [ ] 新增切面后，已回归检查所有"从外部直接读该 Bean 属性"的调用点，确认不会因代理替换而抛 `NullPointerException`。
- [ ] 边界已确认：`@Pointcut` 抽取公共切点、`@Order`/`Ordered` 控制切面间顺序、`@EnableAspectJAutoProxy#proxyTargetClass` 与 JDK/CGLIB 选择策略、`final`/`private` 方法无法被增强、`@Transactional`/`@Async` 与同类内部调用失效同源——这些本册三讲原文均未展开，遇到相关问题时按各自官方文档另行核查。
